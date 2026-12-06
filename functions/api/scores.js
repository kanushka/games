import { json, fail, readJson, playerFor } from '../_shared/http.js';
import { since, standing } from '../_shared/board.js';

// Per game: fastest plausible average speed (m/s) and a little slack for the start.
const LIMITS = { mirrorline: { speed: 18, slack: 40 } };
const MAX_DURATION = 6 * 3600;
const MAX_INPUTS = 200000;
const MIN_GAP_MS = 5000;
const MAX_PER_HOUR = 120;

async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await res.json().catch(() => ({}));
  return out.success === true;
}

export async function onRequestPost({ request, env }) {
  const { uid, player } = await playerFor(request, env);
  if (!uid) return fail(401, 'signed-out');
  if (!player) return fail(403, 'no-profile');

  const b = await readJson(request);
  const limits = LIMITS[b?.game];
  if (!limits) return fail(404, 'unknown-game');
  const { distance, duration, seed } = b;
  const inputs = b.inputs == null ? null : b.inputs;
  if (!Number.isFinite(distance) || distance < 0) return fail(400, 'bad-distance');
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION) return fail(400, 'bad-duration');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return fail(400, 'bad-seed');
  if (inputs !== null && (typeof inputs !== 'string' || inputs.length > MAX_INPUTS)) return fail(400, 'bad-inputs');
  if (distance > duration * limits.speed + limits.slack) return fail(422, 'implausible');
  if (typeof b.turnstile !== 'string' || !b.turnstile) return fail(400, 'no-turnstile');

  const now = Date.now();
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n, MAX(created_at) AS last FROM scores WHERE player_id = ? AND game_id = ? AND created_at > ?',
  ).bind(player.id, b.game, now - 3600000).first();
  if (recent.n >= MAX_PER_HOUR || (recent.last && now - recent.last < MIN_GAP_MS)) return fail(429, 'slow-down');

  if (!(await turnstileOk(env, b.turnstile, request.headers.get('cf-connecting-ip')))) return fail(403, 'turnstile');

  await env.DB.prepare(
    'INSERT INTO scores (player_id, game_id, distance, seed, duration, inputs, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(player.id, b.game, distance, seed, duration, inputs, now).run();

  const [week, all] = await Promise.all([
    standing(env.DB, b.game, since('week', now), player.id),
    standing(env.DB, b.game, 0, player.id),
  ]);
  return json({
    distance,
    week: { rank: week.rank, best: week.distance },
    all: { rank: all.rank, best: all.distance },
  }, 201);
}
