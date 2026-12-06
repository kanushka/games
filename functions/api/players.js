import { json, fail, readJson, playerFor, publicPlayer } from '../_shared/http.js';

const NICK = /^[A-Za-z0-9_-]{3,16}$/;
const RESERVED = new Set(['admin', 'administrator', 'anonymous', 'guest', 'kanushka', 'mod', 'moderator',
  'null', 'official', 'root', 'staff', 'support', 'system', 'undefined', 'you']);

export async function onRequestPost({ request, env }) {
  const { uid, player } = await playerFor(request, env);
  if (!uid) return fail(401, 'signed-out');
  if (player) return fail(409, 'exists', { player: publicPlayer(player) });

  const body = await readJson(request);
  const nickname = typeof body?.nickname === 'string' ? body.nickname.trim() : '';
  if (!NICK.test(nickname)) return fail(400, 'invalid-nickname');
  const key = nickname.toLowerCase();
  if (RESERVED.has(key)) return fail(409, 'taken');

  try {
    const created = await env.DB.prepare(
      'INSERT INTO players (uid, nickname, nickname_key, created_at) VALUES (?, ?, ?, ?) RETURNING nickname, created_at',
    ).bind(uid, nickname, key, Date.now()).first();
    return json({ player: created }, 201);
  } catch (e) {
    if (!/UNIQUE/i.test(String(e?.message))) throw e;
    const again = await playerFor(request, env);
    if (again.player) return fail(409, 'exists', { player: publicPlayer(again.player) });
    return fail(409, 'taken');
  }
}
