import { json, fail, readJson, playerFor } from '../_shared/http.js';
import { gameRules, newRunId, newSeed, RUN_TTL_MS, MAX_OPEN_RUNS } from '../_shared/runs.js';

export async function onRequestPost({ request, env }) {
  const { uid, player } = await playerFor(request, env);
  if (!uid) return fail(401, 'signed-out');
  if (!player) return fail(403, 'no-profile');

  const b = await readJson(request);
  if (!gameRules(b?.game)) return fail(404, 'unknown-game');

  const now = Date.now();
  const id = newRunId();
  const seed = newSeed();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM runs WHERE used_at IS NULL AND started_at < ?').bind(now - RUN_TTL_MS),
    env.DB.prepare(`DELETE FROM runs WHERE player_id = ?1 AND used_at IS NULL AND id NOT IN (
      SELECT id FROM runs WHERE player_id = ?1 AND used_at IS NULL ORDER BY started_at DESC LIMIT ?2)`).bind(player.id, MAX_OPEN_RUNS - 1),
    env.DB.prepare('INSERT INTO runs (id, player_id, game_id, seed, started_at) VALUES (?, ?, ?, ?, ?)').bind(id, player.id, b.game, seed, now),
  ]);
  return json({ runId: id, seed }, 201);
}
