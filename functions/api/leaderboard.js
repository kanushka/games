import { json, fail, playerFor } from '../_shared/http.js';
import { since, standing, top } from '../_shared/board.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const game = url.searchParams.get('game') || '';
  const period = url.searchParams.get('period') === 'week' ? 'week' : 'all';
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 50));
  if (!(await env.DB.prepare('SELECT 1 FROM games WHERE id = ?').bind(game).first())) return fail(404, 'unknown-game');

  const from = since(period, Date.now());
  const [rows, { player }] = await Promise.all([top(env.DB, game, from, limit), playerFor(request, env)]);
  const me = player ? await standing(env.DB, game, from, player.id) : null;
  return json({
    game, period, since: from,
    rows: rows.map((r, i) => ({ rank: i + 1, nickname: r.nickname, distance: r.distance, at: r.created_at, me: !!player && r.player_id === player.id })),
    me: me && { nickname: player.nickname, rank: me.rank, distance: me.distance, at: me.created_at },
  });
}
