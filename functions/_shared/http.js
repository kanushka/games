import { uidFrom } from './auth.js';

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export const fail = (status, error, extra = {}) => json({ error, ...extra }, status);

export async function readJson(request) {
  try { return await request.json(); } catch (e) { return null; }
}

export async function playerFor(request, env) {
  const uid = await uidFrom(request, env);
  if (!uid) return { uid: null, player: null };
  const player = await env.DB.prepare('SELECT id, nickname, created_at FROM players WHERE uid = ?').bind(uid).first();
  return { uid, player };
}

export const publicPlayer = (p) => p && { nickname: p.nickname, created_at: p.created_at };
