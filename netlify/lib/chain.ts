import { CHECK_SQL, runCheck, savedRule, type CheckResult, type Move } from "./check.js";
import type { PoolLike, Queryable } from "./db.js";
import { LOCK_NAMESPACE, LOCK_SQL, SwapInputError } from "./swap.js";

/**
 * Swap chains: kidney exchange for shifts.
 * When nobody can cover a shift outright and no straight trade is legal, a rotation often is:
 * Priya's close goes to Quinn, Quinn's open goes to Remy, Remy's open goes to Priya.
 * One recursive query walks those rotations in Postgres. Every hop is checked with nox_check_swap,
 * the same rest check as every other swap, so a path only grows while its newest worker stays legal.
 */
export const CHAIN_SQL = `WITH RECURSIVE
target AS (
  SELECT s.id, s.worker_id, s.starts_at, w.is_simulation AS sim
  FROM shifts s JOIN workers w ON w.id = s.worker_id
  WHERE s.id = $1
),
-- shifts that can join a rotation: same team, within $3 hours of the shift being given away
cand AS (
  SELECT s.id, s.worker_id
  FROM shifts s
  JOIN workers w ON w.id = s.worker_id
  CROSS JOIN target t
  WHERE w.is_simulation = t.sim
    AND (NOT t.sim OR s.demo_tag LIKE 'chain-%')
    AND s.starts_at BETWEEN t.starts_at - make_interval(hours => $3) AND t.starts_at + make_interval(hours => $3)
),
-- each hop: the last shift in the path goes to the owner of shift b, who hands b on
chain (shift_ids, worker_ids, last_shift, people, min_rest) AS (
  SELECT ARRAY[t.id], ARRAY[t.worker_id], t.id, 1, NULL::numeric FROM target t
  UNION ALL
  SELECT c.shift_ids || b.id, c.worker_ids || b.worker_id, b.id, c.people + 1, least(c.min_rest, e.min_rest)
  FROM chain c
  JOIN cand b ON b.worker_id <> ALL (c.worker_ids)
  CROSS JOIN LATERAL (
    SELECT bool_or(x.too_short OR x.overlap) AS bad, min(x.rest_hours) AS min_rest
    FROM nox_check_swap(jsonb_build_array(
           jsonb_build_object('shift_id', c.last_shift, 'to_worker', b.worker_id),
           jsonb_build_object('shift_id', b.id, 'to_worker', c.worker_ids[1])), $2) x
    WHERE x.worker_id = b.worker_id
  ) e
  WHERE c.people < $4 AND NOT coalesce(e.bad, false)
),
-- close the loop: the last shift goes back to the person who started it
closed AS (
  SELECT c.people, c.shift_ids, c.worker_ids, least(c.min_rest, e.min_rest) AS shortest_rest
  FROM chain c
  CROSS JOIN LATERAL (
    SELECT bool_or(x.too_short OR x.overlap) AS bad, min(x.rest_hours) AS min_rest
    FROM nox_check_swap(jsonb_build_array(
           jsonb_build_object('shift_id', c.last_shift, 'to_worker', c.worker_ids[1]),
           jsonb_build_object('shift_id', c.shift_ids[1], 'to_worker', c.worker_ids[2])), $2) x
    WHERE x.worker_id = c.worker_ids[1]
  ) e
  WHERE c.people >= 2 AND NOT coalesce(e.bad, false)
)
SELECT people, shift_ids, worker_ids, shortest_rest,
       (SELECT coalesce(jsonb_object_agg(z.people, z.n), '{}') FROM (SELECT people, count(*) AS n FROM closed GROUP BY people) z) AS sizes
FROM closed
ORDER BY people < 3, people, shortest_rest DESC NULLS FIRST, shift_ids
LIMIT 5`;

/** How many coworkers could take the shift outright (no trade)? Same check, one move each. */
export const COVERS_SQL = `SELECT count(*) AS covers
FROM workers w
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE x.too_short OR x.overlap) AS bad
  FROM nox_check_swap(jsonb_build_array(jsonb_build_object('shift_id', $1::int, 'to_worker', w.id)), $2::numeric) x
) c
WHERE w.id <> (SELECT worker_id FROM shifts WHERE id = $1)
  AND w.is_simulation = (SELECT wk.is_simulation FROM shifts s JOIN workers wk ON wk.id = s.worker_id WHERE s.id = $1)
  AND (NOT w.is_simulation OR EXISTS (SELECT 1 FROM shifts s2 WHERE s2.worker_id = w.id AND s2.demo_tag LIKE 'chain-%'))
  AND c.bad = 0`;

/** After the UPDATEs, inside the same transaction: the rest around every moved shift, read back from the written rows. */
export const VERIFY_WRITTEN_SQL = `WITH g AS (
  SELECT s.id, s.worker_id, s.starts_at,
         LAG(s.id) OVER w AS prev_id,
         LAG(s.ends_at) OVER w AS prev_end
  FROM shifts s
  WHERE s.worker_id = ANY($1::int[])
  WINDOW w AS (PARTITION BY s.worker_id ORDER BY s.starts_at, s.id)
)
SELECT worker_id, round(min(EXTRACT(EPOCH FROM (starts_at - prev_end)) / 3600.0)::numeric, 2) AS shortest_rest
FROM g
WHERE prev_end IS NOT NULL AND (id = ANY($2::int[]) OR prev_id = ANY($2::int[]))
GROUP BY worker_id`;

export const CHAIN_REREAD_SQL = "SELECT id, worker_id, version FROM shifts WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE";
export const CHAIN_APPLY_SQL = "UPDATE shifts SET worker_id = $2, version = version + 1 WHERE id = $1 AND worker_id = $3 RETURNING id, version";

export const MAX_CHAIN_MOVES = 8;

export interface ChainShift {
  id: number;
  label: string;
  starts_at: string;
  ends_at: string;
}

export interface ChainStep {
  shift: ChainShift;
  from: { id: number; name: string };
  to: { id: number; name: string };
}

export interface WorkerRest {
  id: number;
  name: string;
  /** Shortest rest around the shifts this worker gives and takes. Null: no shift close enough to measure. */
  shortest_rest_hours: number | null;
  ok: boolean;
}

export interface ChainResult {
  found: boolean;
  target: { shift: ChainShift; owner: { id: number; name: string } } | null;
  people: number;
  steps: ChainStep[];
  workers: WorkerRest[];
  moves: Array<Move & { from_worker: number }>;
  /** Legal rotations Postgres found, by size. "2" are straight trades. */
  sizes: Record<string, number>;
  direct_covers: number;
  rule: number;
  ms: number;
  message: string;
  sql: { text: string; params: unknown[] };
  check: CheckResult | null;
}


async function shiftInfo(db: Queryable, ids: number[]) {
  const { rows } = await db.query<any>(
    `SELECT s.id, s.label, s.starts_at, s.ends_at, s.worker_id, w.name, w.is_simulation
     FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE s.id = ANY($1::int[])`,
    [ids],
  );
  return new Map<number, any>(rows.map((r) => [r.id, r]));
}

function toShift(r: any): ChainShift {
  return { id: r.id, label: r.label, starts_at: new Date(r.starts_at).toISOString(), ends_at: new Date(r.ends_at).toISOString() };
}

/** Per-worker verdict from one rest check over every move of the chain. */
export function workerRests(check: CheckResult, workers: Array<{ id: number; name: string }>): WorkerRest[] {
  return workers.map((w) => {
    const mine = check.rows.filter((r) => r.worker_id === w.id);
    const shortest = mine.length ? Math.min(...mine.map((r) => r.rest_hours)) : null;
    return { id: w.id, name: w.name, shortest_rest_hours: shortest, ok: !mine.some((r) => r.too_short || r.overlap) };
  });
}

export async function chainTargetId(db: Queryable): Promise<number | null> {
  const { rows } = await db.query<any>("SELECT id FROM shifts WHERE demo_tag = 'chain-target' LIMIT 1");
  return rows[0]?.id ?? null;
}

/** Find the best legal rotation that takes shiftId off its owner. Reads only. */
export async function findChain(db: Queryable, opts: { shiftId?: number | null; rule?: number; maxPeople?: number } = {}): Promise<ChainResult> {
  const shiftId = opts.shiftId ?? (await chainTargetId(db));
  const rule = opts.rule ?? (await savedRule(db)).hours;
  const maxPeople = Math.min(4, Math.max(3, opts.maxPeople ?? 4));
  const empty: ChainResult = {
    found: false,
    target: null,
    people: 0,
    steps: [],
    workers: [],
    moves: [],
    sizes: {},
    direct_covers: 0,
    rule,
    ms: 0,
    message: "",
    sql: { text: CHAIN_SQL, params: [] },
    check: null,
  };
  if (!shiftId) return { ...empty, message: "The chain scenario is not on this schedule. Reset the sandbox to put it back." };
  const info = await shiftInfo(db, [shiftId]);
  const t = info.get(shiftId);
  if (!t) throw new SwapInputError("That shift no longer exists. Reload the schedule.");
  // The 3-person demo team works across a week; the real schedule is dense, so look two days each way.
  const windowHours = t.is_simulation ? 96 : 48;
  const params = [shiftId, rule, windowHours, maxPeople];

  const t0 = performance.now();
  const [{ rows }, covers] = await Promise.all([db.query<any>(CHAIN_SQL, params), db.query<any>(COVERS_SQL, [shiftId, rule])]);
  const ms = Math.round(performance.now() - t0);

  const target = { shift: toShift(t), owner: { id: t.worker_id, name: t.name } };
  const sizes: Record<string, number> = Object.fromEntries(Object.entries(rows[0]?.sizes ?? {}).map(([k, v]) => [k, Number(v)]));
  const direct_covers = Number(covers.rows[0]?.covers ?? 0);
  const best = rows.find((r) => r.people >= 3);
  if (!best) {
    return {
      ...empty,
      target,
      sizes,
      direct_covers,
      ms,
      sql: { text: CHAIN_SQL, params },
      message: `No legal rotation of 3 or 4 people takes ${t.name}'s ${t.label.toLowerCase()} at ${rule} hours' rest.`,
    };
  }

  const shiftIds: number[] = best.shift_ids;
  const workerIds: number[] = best.worker_ids;
  const shifts = await shiftInfo(db, shiftIds);
  const names = new Map<number, string>();
  for (const s of shifts.values()) names.set(s.worker_id, s.name);
  const k = shiftIds.length;
  const moves = shiftIds.map((id, i) => ({ shift_id: id, to_worker: workerIds[(i + 1) % k], from_worker: workerIds[i] }));
  const steps: ChainStep[] = moves.map((m) => ({
    shift: toShift(shifts.get(m.shift_id)),
    from: { id: m.from_worker, name: names.get(m.from_worker) ?? `#${m.from_worker}` },
    to: { id: m.to_worker, name: names.get(m.to_worker) ?? `#${m.to_worker}` },
  }));
  // Belt and braces: the whole rotation, every move at once, through the same check every swap uses.
  const check = await runCheck(db, moves, rule);
  const workers = workerRests(
    check,
    workerIds.map((id) => ({ id, name: names.get(id) ?? `#${id}` })),
  );
  const loop = [...workerIds, workerIds[0]].map((id) => names.get(id)).join(" -> ");
  return {
    found: check.allowed,
    target,
    people: k,
    steps,
    workers,
    moves,
    sizes,
    direct_covers,
    rule,
    ms,
    message: check.allowed
      ? `${k}-way rotation found: ${loop}. Everyone keeps ${rule} hours' rest or more.`
      : `The rotation ${loop} failed the full re-check. ${check.message}`,
    sql: { text: CHAIN_SQL, params },
    check,
  };
}

/* ---------------- Atomic apply ---------------- */

export interface ApplyStep {
  at_ms: number;
  what: string;
  sql?: string;
  params?: unknown[];
}

export interface ApplyOutcome {
  status: "committed" | "verified" | "refused";
  /** True on production: the whole transaction ran, then rolled back on purpose. */
  dry_run: boolean;
  check: CheckResult | null;
  workers: WorkerRest[];
  lock_ids: number[];
  lock_wait_ms: number;
  steps: ApplyStep[];
  message: string;
}

export interface ApplyMove {
  shift_id: number;
  to_worker: number;
  /** Who the plan expects owns the shift now. If someone else does, the plan is stale and nothing is written. */
  from_worker?: number;
}

export function validateMoves(raw: unknown): ApplyMove[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new SwapInputError("There is no plan to apply.");
  if (raw.length > MAX_CHAIN_MOVES) throw new SwapInputError(`A plan can move at most ${MAX_CHAIN_MOVES} shifts.`);
  const moves = raw.map((m: any) => ({
    shift_id: Number(m?.shift_id),
    to_worker: Number(m?.to_worker),
    from_worker: m?.from_worker === undefined || m?.from_worker === null ? undefined : Number(m.from_worker),
  }));
  for (const m of moves) {
    if (!Number.isInteger(m.shift_id) || !Number.isInteger(m.to_worker) || (m.from_worker !== undefined && !Number.isInteger(m.from_worker))) {
      throw new SwapInputError("Each step needs a shift and the coworker who takes it.");
    }
  }
  if (new Set(moves.map((m) => m.shift_id)).size !== moves.length) throw new SwapInputError("A plan can move each shift only once.");
  return moves;
}

/**
 * Apply a whole plan (a rotation, or any set of moves) in ONE transaction:
 * 1. BEGIN
 * 2. advisory locks on every worker involved, lowest id first, the same lock a single swap takes
 * 3. re-read every shift FOR UPDATE and confirm who owns it now
 * 4. one rest check over every move at once; any worker under the rule rolls the lot back
 * 5. UPDATE every shift (version + 1), read the written rows back, re-check the rest around them
 * 6. COMMIT, or on production ROLLBACK on purpose: verified in Postgres, nothing saved
 */
export async function applyChain(pool: PoolLike, input: { moves: ApplyMove[]; commit: boolean }): Promise<ApplyOutcome> {
  const moves = validateMoves(input.moves);
  const steps: ApplyStep[] = [];
  const t0 = performance.now();
  const mark = (what: string, sql?: string, params?: unknown[]) => steps.push({ at_ms: Math.round(performance.now() - t0), what, sql, params });
  const shiftIds = moves.map((m) => m.shift_id);

  const client = await pool.connect();
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const pre = await client.query<any>("SELECT id, worker_id FROM shifts WHERE id = ANY($1::int[])", [shiftIds]);
      const owner = new Map<number, number>(pre.rows.map((r) => [r.id, r.worker_id]));
      for (const m of moves) {
        const now = owner.get(m.shift_id);
        if (now === undefined) throw new SwapInputError("A shift in this plan no longer exists. Find a new plan.");
        if (m.from_worker !== undefined && m.from_worker !== now) throw new SwapInputError("The schedule changed since this plan was made. Find a new plan.");
        if (now === m.to_worker) throw new SwapInputError("A step in this plan gives a shift to the person who already works it.");
      }
      const takers = [...new Set(moves.map((m) => m.to_worker))];
      const known = await client.query<any>("SELECT id, name FROM workers WHERE id = ANY($1::int[])", [[...new Set([...takers, ...owner.values()])]]);
      if (known.rows.length < new Set([...takers, ...owner.values()]).size) throw new SwapInputError("A coworker in this plan is not on the schedule.");
      const nameOf = new Map<number, string>(known.rows.map((r) => [r.id, r.name]));

      await client.query("BEGIN");
      mark("BEGIN", "BEGIN");
      const lockIds = [...new Set([...owner.values(), ...takers])].sort((a, b) => a - b);
      mark(`waiting for locks on workers ${lockIds.join(", ")} (lowest id first)`);
      const lockStart = performance.now();
      for (const id of lockIds) await client.query(LOCK_SQL, [LOCK_NAMESPACE, id]);
      const lockWait = Math.round(performance.now() - lockStart);
      mark(`got all ${lockIds.length} locks after ${lockWait} ms`, LOCK_SQL, [LOCK_NAMESPACE, lockIds]);

      const reread = await client.query<any>(CHAIN_REREAD_SQL, [shiftIds]);
      mark(`re-read ${reread.rows.length} shifts FOR UPDATE`, CHAIN_REREAD_SQL, [shiftIds]);
      const moved = reread.rows.length !== shiftIds.length || reread.rows.some((r) => owner.get(r.id) !== r.worker_id);
      if (moved) {
        await client.query("ROLLBACK");
        mark("a shift changed hands while we waited, starting again", "ROLLBACK");
        continue;
      }

      const rule = (await savedRule(client)).hours;
      const plain = moves.map((m) => ({ shift_id: m.shift_id, to_worker: m.to_worker }));
      const check = await runCheck(client, plain, rule);
      const people = lockIds.map((id) => ({ id, name: nameOf.get(id) ?? `#${id}` }));
      const workers = workerRests(check, people);
      mark(check.allowed ? `rest check passed for all ${people.length} workers` : "rest check failed", CHECK_SQL, check.sql.params);

      if (!check.allowed) {
        await client.query("ROLLBACK");
        mark("ROLLBACK: nothing was written", "ROLLBACK");
        return { status: "refused", dry_run: !input.commit, check, workers, lock_ids: lockIds, lock_wait_ms: lockWait, steps, message: check.message };
      }

      for (const m of moves) {
        const done = await client.query<any>(CHAIN_APPLY_SQL, [m.shift_id, m.to_worker, owner.get(m.shift_id)]);
        if (!done.rows[0]) throw new Error("chain update touched no row");
      }
      mark(`updated ${moves.length} shifts, version + 1 each`, CHAIN_APPLY_SQL, moves.map((m) => [m.shift_id, m.to_worker, owner.get(m.shift_id)]));

      // Read the written rows back, still inside the transaction, and measure the rest around every moved shift.
      const written = await client.query<any>(VERIFY_WRITTEN_SQL, [lockIds, shiftIds]);
      const short = written.rows.find((r) => Number(r.shortest_rest) < rule);
      mark(short ? "the written schedule broke the rule" : "read the written rows back: every gap still at or above the rule", VERIFY_WRITTEN_SQL, [lockIds, shiftIds]);
      if (short) {
        await client.query("ROLLBACK");
        mark("ROLLBACK: nothing was written", "ROLLBACK");
        return {
          status: "refused",
          dry_run: !input.commit,
          check,
          workers,
          lock_ids: lockIds,
          lock_wait_ms: lockWait,
          steps,
          message: `No. ${nameOf.get(short.worker_id) ?? "A worker"} would have ${Number(short.shortest_rest)} hours' rest, rule is ${rule}.`,
        };
      }

      const sim = await client.query<any>("SELECT id FROM workers WHERE id = ANY($1::int[]) AND is_simulation", [lockIds]);
      const simulation = sim.rows.length > 0;
      for (const m of moves) {
        await client.query(
          `INSERT INTO swap_requests (shift_a_id, giver_id, taker_id, requested_by, status, reason, is_simulation)
           VALUES ($1, $2, $3, $2, 'approved', 'chain', $4)`,
          [m.shift_id, owner.get(m.shift_id), m.to_worker, simulation],
        );
      }

      if (input.commit) {
        await client.query("COMMIT");
        mark("COMMIT", "COMMIT");
        return { status: "committed", dry_run: false, check, workers, lock_ids: lockIds, lock_wait_ms: lockWait, steps, message: `Committed. ${moves.length} shifts changed hands in one transaction.` };
      }
      await client.query("ROLLBACK");
      mark("ROLLBACK on purpose: this is the live site", "ROLLBACK");
      return {
        status: "verified",
        dry_run: true,
        check,
        workers,
        lock_ids: lockIds,
        lock_wait_ms: lockWait,
        steps,
        message: "Verified in Postgres; switch to the sandbox branch to commit changes for real.",
      };
    }
    throw new SwapInputError("The schedule kept changing while we tried. Find a new plan and try again.");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* connection may already be closed */
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Sandbox only: put Priya, Quinn and Remy back as they were, without touching anything else. */
export async function restoreChainScenario(db: Queryable) {
  await db.query("SELECT nox_seed_chain()");
}
