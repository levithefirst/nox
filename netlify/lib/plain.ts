import type { Move } from "./check.js";
import type { Queryable } from "./db.js";

/**
 * What a plain swap app checks: only that nobody ends up on two shifts at the same time.
 * It ignores the rest between shifts. Nox shows this next to its own answer, so the contrast is computed, not typed.
 */
export const PLAIN_SQL = `WITH moves AS (
  SELECT (m->>'shift_id')::int AS shift_id, (m->>'to_worker')::int AS to_worker
  FROM jsonb_array_elements($1::jsonb) m
),
after_swap AS (
  SELECT s.id, COALESCE(mv.to_worker, s.worker_id) AS wid, s.starts_at, s.ends_at, (mv.shift_id IS NOT NULL) AS is_moved
  FROM shifts s LEFT JOIN moves mv ON mv.shift_id = s.id
)
SELECT count(*)::int AS clashes
FROM after_swap a
JOIN after_swap b ON b.wid = a.wid AND b.id <> a.id
WHERE a.is_moved
  AND a.starts_at < b.ends_at
  AND b.starts_at < a.ends_at`;

export interface PlainCheck {
  allowed: boolean;
  clashes: number;
  sql: { text: string; params: unknown[] };
}

export async function runPlainCheck(db: Queryable, moves: Move[]): Promise<PlainCheck> {
  const { rows } = await db.query<any>(PLAIN_SQL, [JSON.stringify(moves)]);
  const clashes = Number(rows[0]?.clashes ?? 0);
  return { allowed: clashes === 0, clashes, sql: { text: PLAIN_SQL, params: [moves] } };
}
