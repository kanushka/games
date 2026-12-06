// Firebase ID tokens are RS256 JWTs signed by Google's securetoken keys.
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SKEW = 60;

let jwks = { keys: null, until: 0 };

async function fetchKeys(force) {
  if (!force && jwks.keys && Date.now() < jwks.until) return jwks.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  const { keys } = await res.json();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') || '')?.[1] || 3600);
  jwks = { keys, until: Date.now() + maxAge * 1000 };
  return keys;
}

function b64urlBytes(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64urlJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
}

// Returns the uid, or throws. `getKeys(force)` is injectable for tests.
export async function verifyIdToken(token, projectId, { now = Date.now() / 1000, getKeys = fetchKeys } = {}) {
  if (!projectId) throw new Error('no project');
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('malformed');
  const [h, p, sig] = parts;
  const header = b64urlJson(h);
  const claims = b64urlJson(p);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('bad header');

  let jwk = (await getKeys(false)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await getKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown kid');
  const key = await crypto.subtle.importKey(
    'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');

  if (claims.aud !== projectId) throw new Error('bad aud');
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('bad iss');
  if (typeof claims.exp !== 'number' || claims.exp <= now - SKEW) throw new Error('expired');
  if (typeof claims.iat !== 'number' || claims.iat > now + SKEW) throw new Error('bad iat');
  if (typeof claims.auth_time !== 'number' || claims.auth_time > now + SKEW) throw new Error('bad auth_time');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128) throw new Error('bad sub');
  return claims.sub;
}

export function isLocal(request) {
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function devAuth(request, env) {
  return env.DEV_AUTH === '1' && isLocal(request);
}

// The caller's uid from "Authorization: Bearer <id token>", or null.
export async function uidFrom(request, env) {
  const m = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '');
  if (!m) return null;
  const token = m[1];
  if (token.startsWith('dev:')) {
    const name = token.slice(4);
    return devAuth(request, env) && /^[\w-]{1,32}$/.test(name) ? `dev:${name}` : null;
  }
  try {
    return await verifyIdToken(token, env.FIREBASE_PROJECT_ID);
  } catch (e) {
    return null;
  }
}
