import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyIdToken } from '../functions/_shared/auth.js';
import { weekStart } from '../functions/_shared/board.js';

const PROJECT = 'demo-games';
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true, ['sign', 'verify'],
);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
const getKeys = async () => [jwk];
const now = 1_800_000_000;

async function sign(claims, header = { alg: 'RS256', kid: 'k1' }, key = privateKey) {
  const body = `${enc(header)}.${enc(claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(sig).toString('base64url')}`;
}
const good = { aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: 'u1', iat: now - 10, auth_time: now - 10, exp: now + 3000 };
const verify = (t) => verifyIdToken(t, PROJECT, { now, getKeys });

test('accepts a valid token', async () => {
  assert.equal(await verify(await sign(good)), 'u1');
});

test('rejects bad claims', async () => {
  for (const bad of [{ aud: 'other' }, { iss: 'https://evil' }, { exp: now - 600 }, { iat: now + 600 }, { sub: '' }]) {
    await assert.rejects(verify(await sign({ ...good, ...bad })));
  }
});

test('rejects tampered, unknown kid and wrong key', async () => {
  const t = await sign(good);
  const [h, , s] = t.split('.');
  await assert.rejects(verify(`${h}.${enc({ ...good, sub: 'u2' })}.${s}`));
  await assert.rejects(verify(await sign(good, { alg: 'RS256', kid: 'nope' })));
  await assert.rejects(verify(await sign(good, { alg: 'none', kid: 'k1' })));
  const other = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  await assert.rejects(verify(await sign(good, undefined, other.privateKey)));
});

test('week starts Monday UTC', () => {
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 7, 12))).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 13, 23))).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(new Date(weekStart(Date.UTC(2026, 11, 14, 0))).toISOString(), '2026-12-14T00:00:00.000Z');
});
