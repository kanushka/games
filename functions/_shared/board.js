// Week boards start Monday 00:00 UTC.
export function weekStart(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
}

export const since = (period, now) => (period === 'week' ? weekStart(now) : 0);

// Best run per player; ties go to whoever got there first.
const BEST = `
  WITH best AS (
    SELECT player_id, distance, created_at,
      ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY distance DESC, created_at ASC) AS rn
    FROM scores WHERE game_id = ?1 AND created_at >= ?2 AND hidden = 0
  )`;

export async function top(db, game, from, limit) {
  const { results } = await db.prepare(`${BEST}
    SELECT p.id AS player_id, p.nickname, b.distance, b.created_at
    FROM best b JOIN players p ON p.id = b.player_id
    WHERE b.rn = 1 ORDER BY b.distance DESC, b.created_at ASC LIMIT ?3`).bind(game, from, limit).all();
  return results;
}

export async function standing(db, game, from, playerId) {
  return db.prepare(`${BEST}
    , mine AS (SELECT distance, created_at FROM best WHERE player_id = ?3 AND rn = 1)
    SELECT mine.distance, mine.created_at,
      1 + (SELECT COUNT(*) FROM best b WHERE b.rn = 1 AND (b.distance > mine.distance
        OR (b.distance = mine.distance AND b.created_at < mine.created_at))) AS rank
    FROM mine`).bind(game, from, playerId).first();
}
