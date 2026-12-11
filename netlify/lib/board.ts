import { CHECK_SQL, describe, movesFor, normaliseRow, runCheck, WINDOW_END, WINDOW_START, type CheckResult } from "./check.js";
import type { PoolLike, Queryable } from "./db.js";
import { runPlainCheck, type PlainCheck } from "./plain.js";
import { performSwap, type SwapOutcome } from "./swap.js";

/** One query for the whole heatmap: every shift in the window with the rest before it. */
export const HEATMAP_SQL = `WITH s AS (
  SELECT sh.id, sh.worker_id, sh.starts_at, sh.ends_at, sh.label, sh.version, sh.demo_tag,
         LAG(sh.ends_at) OVER (PARTITION BY sh.worker_id ORDER BY sh.starts_at, sh.id) AS prev_end
  FROM shifts sh
  JOIN workers w ON w.id = sh.worker_id
  WHERE NOT w.is_simulation
)
SELECT id, worker_id, starts_at, ends_at, label, version, demo_tag, prev_end,
       round((EXTRACT(EPOCH FROM (starts_at - prev_end)) / 3600.0)::numeric, 2) AS rest_before
FROM s
WHERE starts_at >= $1 AND starts_at < $2
ORDER BY worker_id, starts_at`;

/** "Find me a legal swap tonight": every coworker who could take the shift with both workers at or above the rule. */
export const FINDER_SQL = `SELECT w.id AS worker_id, w.name, c.taker_min_rest, c.giver_min_rest, c.gaps
FROM workers w
CROSS JOIN LATERAL (
  SELECT min(x.rest_hours) FILTER (WHERE x.worker_id = w.id)  AS taker_min_rest,
         min(x.rest_hours) FILTER (WHERE x.worker_id <> w.id) AS giver_min_rest,
         count(*) FILTER (WHERE x.too_short OR x.overlap)      AS bad,
         coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.rest_hours) FILTER (WHERE x.worker_id IS NOT NULL), '[]') AS gaps
  FROM nox_check_swap(jsonb_build_array(jsonb_build_object('shift_id', $1::int, 'to_worker', w.id)), $2::numeric) x
) c
WHERE w.id <> (SELECT worker_id FROM shifts WHERE id = $1)
  AND NOT w.is_simulation
  AND c.bad = 0
ORDER BY c.taker_min_rest DESC NULLS FIRST, w.name`;

export const COUNTS_SQL = `SELECT
  (SELECT count(*) FROM swap_requests WHERE is_seeded) AS seeded_requests,
  (SELECT count(*) FROM swap_requests WHERE is_seeded AND status = 'refused') AS seeded_refused,
  (SELECT count(DISTINCT swap_request_id) FROM refusals WHERE source = 'live') AS live_refused,
  (SELECT count(*) FROM workers WHERE is_seeded AND NOT is_simulation) AS seeded_people,
  (SELECT count(*) FROM swap_requests WHERE NOT is_simulation AND status IN ('approved', 'refused')) AS swaps_checked,
  (SELECT count(DISTINCT swap_request_id) FROM refusals WHERE source IN ('seed', 'live')) AS refusals_total,
  (SELECT coalesce(sum(calls), 0) FROM ai_usage) AS ai_live_calls,
  (SELECT coalesce(sum(hits), 0) FROM ai_cache) AS ai_cache_hits,
  (SELECT count(*) FROM ai_cache) AS ai_cached_answers`;

export const REFUSALS_SQL = `SELECT r.id, r.swap_request_id, r.worker_name, r.prev_shift_end, r.next_shift_start,
       r.rest_hours, r.rule_hours, r.sql_text, r.sql_params, r.source, r.created_at
FROM refusals r
ORDER BY CASE r.source WHEN 'seed' THEN 1 ELSE 0 END, r.created_at DESC, r.id DESC
LIMIT $1`;

export interface Hero {
  shift_id: number;
  giver: { id: number; name: string };
  taker: { id: number; name: string };
  starts_at: string;
  ends_at: string;
  check: CheckResult;
  plain: PlainCheck;
  /** The best coworker who could take the hero shift instead, from the same SQL as the legal swap finder. */
  topLegal: TopLegal | null;
}

/** "No, but this one works": the first row FINDER_SQL returns (most rest for the taker, then name). */
export interface TopLegal {
  shiftId: number;
  workerId: number;
  workerName: string;
  shortestRestHours: number | null;
  rule: number;
}

export async function topLegalSwap(db: Queryable, shiftId: number, rule: number): Promise<TopLegal | null> {
  const { options } = await findLegalSwaps(db, shiftId, rule);
  const o = options[0];
  if (!o) return null;
  return { shiftId, workerId: o.worker_id, workerName: o.name, shortestRestHours: o.taker_min_rest, rule };
}

export async function findHero(db: Queryable, rule: number): Promise<Hero | null> {
  const { rows } = await db.query<any>(
    `SELECT s.id, s.starts_at, s.ends_at, g.id AS giver_id, g.name AS giver_name, t.id AS taker_id, t.name AS taker_name
     FROM shifts s
     JOIN workers g ON g.id = s.worker_id
     JOIN workers t ON t.name = 'Ana' AND t.is_seeded
     WHERE s.demo_tag = 'hero'
     LIMIT 1`,
  );
  const h = rows[0];
  if (!h || h.giver_id === h.taker_id) return null;
  const moves = movesFor(h.id, h.giver_id, h.taker_id);
  const [check, plain, topLegal] = await Promise.all([runCheck(db, moves, rule), runPlainCheck(db, moves), topLegalSwap(db, h.id, rule)]);
  return {
    shift_id: h.id,
    giver: { id: h.giver_id, name: h.giver_name },
    taker: { id: h.taker_id, name: h.taker_name },
    starts_at: new Date(h.starts_at).toISOString(),
    ends_at: new Date(h.ends_at).toISOString(),
    check,
    plain,
    topLegal,
  };
}

export async function loadHeatmap(db: Queryable) {
  const params = [WINDOW_START, WINDOW_END];
  const { rows } = await db.query<any>(HEATMAP_SQL, params);
  return {
    shifts: rows.map((r) => ({
      id: r.id,
      worker_id: r.worker_id,
      starts_at: new Date(r.starts_at).toISOString(),
      ends_at: new Date(r.ends_at).toISOString(),
      label: r.label,
      version: r.version,
      demo_tag: r.demo_tag,
      prev_end: r.prev_end ? new Date(r.prev_end).toISOString() : null,
      rest_before: r.rest_before === null ? null : Number(r.rest_before),
    })),
    sql: { text: HEATMAP_SQL, params },
  };
}

export async function loadRefusals(db: Queryable, limit = 60) {
  const { rows } = await db.query<any>(REFUSALS_SQL, [limit]);
  return rows.map((r) => {
    const rest = Number(r.rest_hours);
    const rule = Number(r.rule_hours);
    const row = normaliseRow({ ...r, rest_hours: rest, rule_hours_used: rule, overlap: rest < 0, too_short: true });
    return {
      id: r.id,
      swap_request_id: r.swap_request_id,
      worker_name: r.worker_name,
      prev_shift_end: row.prev_shift_end,
      next_shift_start: row.next_shift_start,
      rest_hours: rest,
      rule_hours: rule,
      sql_text: r.sql_text,
      sql_params: r.sql_params,
      source: r.source,
      created_at: new Date(r.created_at).toISOString(),
      message: describe(false, row, rule),
    };
  });
}

export async function loadCounts(db: Queryable) {
  const r = await loadCountsRaw(db);
  return countsFrom(r);
}

export function countsFrom(r: any) {
  return {
    seeded_requests: Number(r.seeded_requests),
    seeded_refused: Number(r.seeded_refused),
    live_refused: Number(r.live_refused),
    seeded_people: Number(r.seeded_people),
    as_of: new Date().toISOString(),
  };
}

/** The "Netlify at work" strip: the same one counts query, no extra request. */
export function primitiveStats(r: Awaited<ReturnType<typeof loadCountsRaw>>) {
  return {
    swaps_checked: Number(r.swaps_checked),
    refusals_total: Number(r.refusals_total),
    ai_live_calls: Number(r.ai_live_calls),
    ai_cache_hits: Number(r.ai_cache_hits),
    ai_cached_answers: Number(r.ai_cached_answers),
  };
}

export async function loadCountsRaw(db: Queryable): Promise<any> {
  const { rows } = await db.query<any>(COUNTS_SQL);
  return rows[0];
}

export async function loadWorkers(db: Queryable) {
  const { rows } = await db.query<any>("SELECT id, name, is_seeded FROM workers WHERE NOT is_simulation ORDER BY id");
  return rows;
}

export async function functionSource(db: Queryable): Promise<string> {
  try {
    const { rows } = await db.query<any>("SELECT pg_get_functiondef('nox_check_swap'::regproc) AS def");
    return rows[0]?.def ?? "";
  } catch {
    return "";
  }
}

export async function findLegalSwaps(db: Queryable, shiftId: number, rule: number) {
  const params = [shiftId, rule];
  const { rows } = await db.query<any>(FINDER_SQL, params);
  return {
    options: rows.map((r) => ({
      worker_id: r.worker_id,
      name: r.name,
      taker_min_rest: r.taker_min_rest === null ? null : Number(r.taker_min_rest),
      giver_min_rest: r.giver_min_rest === null ? null : Number(r.giver_min_rest),
      gaps: (r.gaps as any[]).map(normaliseRow),
    })),
    sql: { text: FINDER_SQL, params },
  };
}

/* ---------------- Race demo ---------------- */

export interface RaceResult {
  ran: boolean;
  note: string;
  requests: Array<SwapOutcome & { label: string; shift: { id: number; label: string; starts_at: string; ends_at: string } }>;
  cleaned_up: boolean;
}

const RACE_GUARD = [4243, 0];

/**
 * Two swaps fired at the same moment on two separate connections.
 * Rae's Monday close and Sol's Tuesday open both go to Tam. Each is legal alone.
 * Together Tam would close at 23:00 and open at 07:00, so whichever request gets the lock
 * second must be refused once it re-checks the committed schedule.
 * The race uses three simulation-only workers, and afterwards puts their shifts back,
 * so the 12-person schedule is never touched. On production it also deletes its own rows.
 */
export async function runRace(pool: PoolLike, opts: { keepRecords: boolean; holdMs?: number }): Promise<RaceResult> {
  const guard = await pool.connect();
  try {
    // The local Netlify Database emulator (PGlite, built with Emscripten) runs every connection in one
    // shared session, so two transactions cannot truly race there. Say so rather than show a fake result.
    const ver = await guard.query<any>("SELECT version() AS v");
    if (/emscripten|emcc/i.test(String(ver.rows[0]?.v ?? ""))) {
      return {
        ran: false,
        note: "This is the local Netlify Database emulator, which runs every connection in one shared session, so two transactions cannot race here. Set NOX_DB_URL to a real Postgres, or run it on the deployed sandbox.",
        requests: [],
        cleaned_up: false,
      };
    }
    const got = await guard.query<any>("SELECT pg_try_advisory_lock($1, $2) AS ok", RACE_GUARD);
    if (!got.rows[0]?.ok) {
      return { ran: false, note: "Someone else is running the race right now. Try again in a few seconds.", requests: [], cleaned_up: false };
    }
    try {
      await restoreRace(guard);
      const { rows } = await guard.query<any>(
        `SELECT s.id, s.label, s.starts_at, s.ends_at, s.demo_tag, s.worker_id
         FROM shifts s WHERE s.demo_tag IN ('race-rae', 'race-sol') ORDER BY s.starts_at`,
      );
      const tam = await guard.query<any>("SELECT id FROM workers WHERE name = 'Tam' AND is_simulation LIMIT 1");
      if (rows.length < 2 || !tam.rows[0]) {
        return { ran: false, note: "The race demo shifts are missing. Press Reset sandbox to restore them.", requests: [], cleaned_up: false };
      }
      const tamId = tam.rows[0].id;
      const hold = opts.holdMs ?? 600;
      const labels = ["Request A: Rae gives her Monday close to Tam", "Request B: Sol gives her Tuesday open to Tam"];
      // Fire both at once. Each runs in its own transaction on its own connection.
      const settled = await Promise.allSettled(
        rows.slice(0, 2).map((s) => performSwap(pool, { shiftAId: s.id, takerId: tamId, source: "simulation", holdMs: hold })),
      );
      const requests = settled.map((p, i) => {
        const s = rows[i];
        const shift = { id: s.id, label: s.label, starts_at: new Date(s.starts_at).toISOString(), ends_at: new Date(s.ends_at).toISOString() };
        if (p.status === "fulfilled") return { ...p.value, label: labels[i], shift };
        return {
          status: "error" as const,
          swap_request_id: null,
          check: null,
          giver: null,
          taker: null,
          lock_wait_ms: 0,
          steps: [],
          error: String((p.reason as Error)?.message || p.reason),
          label: labels[i],
          shift,
        };
      });
      const ids = requests.map((r) => r.swap_request_id).filter((x): x is number => x !== null);
      await restoreRace(guard);
      if (!opts.keepRecords && ids.length) {
        await guard.query("DELETE FROM swap_requests WHERE id = ANY($1::int[]) AND is_simulation", [ids]);
      }
      return {
        ran: true,
        note: opts.keepRecords
          ? "Both requests ran for real against this database branch. Tam's shifts were put back afterwards so you can run it again."
          : "Both requests ran for real, on three demo-only workers. Their shifts were put back and the race records removed, so the live schedule is unchanged.",
        requests,
        cleaned_up: true,
      };
    } finally {
      await guard.query("SELECT pg_advisory_unlock($1, $2)", RACE_GUARD);
    }
  } finally {
    guard.release();
  }
}

async function restoreRace(db: Queryable) {
  await db.query(
    `UPDATE shifts s SET worker_id = w.id, version = s.version + 1
     FROM workers w
     WHERE w.is_simulation AND s.demo_tag = 'race-' || lower(w.name) AND s.worker_id <> w.id`,
  );
}

export { CHECK_SQL };
