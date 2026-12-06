import { json, fail, playerFor, publicPlayer } from '../_shared/http.js';

export async function onRequestGet({ request, env }) {
  const { uid, player } = await playerFor(request, env);
  if (!uid) return fail(401, 'signed-out');
  return json({ player: publicPlayer(player) });
}
