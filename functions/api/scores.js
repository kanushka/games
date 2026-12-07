import { json, fail, readJsonCapped, TooLarge, playerFor } from '../_shared/http.js';
import { isLocal } from '../_shared/auth.js';
import { since, standing } from '../_shared/board.js';
import { gameRules, checkInputs, RUN_ID, RUN_TTL_MS, RUN_CLOCK_SLACK_MS } from '../_shared/runs.js';

const MAX_BODY = 300 * 1024;
const MIN_GAP_MS = 5000;
const MAX_PER_HOUR = 60;
const TURNSTILE_HOST = 'games.kanushka.com';
const TURNSTILE_ACTION = 'score';
// Cloudflare's test secrets answer with hostname example.com.
const DEV_TURNSTILE_HOSTS = new Set(['localhost', '127.0.0.1', 'example.com']);

export async function turnstileOk(request, env, token) {
  if (!env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await res.json().catch(() => ({}));
  if (out.success !== true) return false;
  if (isLocal(request)) return DEV_TURNSTILE_HOSTS.has(out.hostname);
  return out.hostname === TURNSTILE_HOST && out.action === TURNSTILE_ACTION;
}

export async function onRequestPost({ request, env }) {
  const { uid, player } = await playerFor(request, env);
  if (!uid) return fail(401, 'signed-out');
  if (!player) return fail(403, 'no-profile');

  let b;
  try {
    b = await readJsonCapped(request, MAX_BODY);
  } catch (e) {
    if (e instanceof TooLarge) return fail(413, 'too-large');
    throw e;
  }
  const rules = gameRules(b?.game);
  if (!rules) return fail(404, 'unknown-game');
  const { distance, duration, runId, inputs } = b;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) return fail(400, 'no-run');
  if (!Number.isFinite(distance) || distance < 0) return fail(400, 'bad-distance');
  if (!Number.isFinite(duration) || duration <= 0 || duration > rules.maxDuration) return fail(400, 'bad-duration');
  if (distance > duration * rules.speed + rules.slack) return fail(422, 'implausible');
  const bad = checkInputs(rules, inputs, duration, distance);
  if (bad) return fail(bad === 'implausible' ? 422 : 400, bad);
  if (typeof b.turnstile !== 'string' || !b.turnstile) return fail(400, 'no-turnstile');

  const now = Date.now();
  const run = await env.DB.prepare('SELECT player_id, game_id, started_at, used_at FROM runs WHERE id = ?').bind(runId).first();
  if (!run || run.player_id !== player.id || run.game_id !== b.game || run.started_at < now - RUN_TTL_MS) return fail(403, 'bad-run');
  if (run.used_at != null) return fail(409, 'run-used');
  if (duration * 1000 > now - run.started_at + RUN_CLOCK_SLACK_MS) return fail(422, 'implausible');

  if (!(await turnstileOk(request, env, b.turnstile))) return fail(403, 'turnstile');

  const at = Date.now();
  let inserted;
  try {
    [inserted] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO scores (player_id, game_id, distance, seed, duration, inputs, created_at, run_id)
        SELECT r.player_id, r.game_id, ?1, r.seed, ?2, ?3, ?4, r.id FROM runs r
        WHERE r.id = ?5 AND r.player_id = ?6 AND r.game_id = ?7 AND r.used_at IS NULL
          AND r.started_at >= ?8 AND r.started_at <= ?9
          AND NOT EXISTS (SELECT 1 FROM scores WHERE player_id = ?6 AND game_id = ?7 AND created_at > ?10)
          AND (SELECT COUNT(*) FROM scores WHERE player_id = ?6 AND game_id = ?7 AND created_at > ?11) < ?12`)
        .bind(distance, duration, inputs, at, runId, player.id, b.game,
          at - RUN_TTL_MS, at - duration * 1000 + RUN_CLOCK_SLACK_MS, at - MIN_GAP_MS, at - 3600000, MAX_PER_HOUR),
      env.DB.prepare('UPDATE runs SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL AND EXISTS (SELECT 1 FROM scores WHERE run_id = ?2)')
        .bind(at, runId),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return fail(409, 'run-used');
    throw e;
  }
  if (!inserted.meta.changes) {
    const again = await env.DB.prepare('SELECT used_at FROM runs WHERE id = ?').bind(runId).first();
    return again?.used_at != null ? fail(409, 'run-used') : fail(429, 'slow-down');
  }

  const [week, all] = await Promise.all([
    standing(env.DB, b.game, since('week', at), player.id),
    standing(env.DB, b.game, 0, player.id),
  ]);
  return json({
    distance,
    week: { rank: week.rank, best: week.distance },
    all: { rank: all.rank, best: all.distance },
  }, 201);
}
