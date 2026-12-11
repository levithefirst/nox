import { CHECK_SQL, movesFor, runCheck, savedRule, type CheckResult } from "./check.js";
import type { PoolLike } from "./db.js";

export type RefusalSource = "live" | "simulation";

export interface SwapInput {
  shiftAId: number;
  takerId: number;
  shiftBId?: number | null;
  source: RefusalSource;
  /** Simulation only: hold the lock this long before COMMIT so a racing request visibly waits. */
  holdMs?: number;
  label?: string;
}

export interface SwapStep {
  at_ms: number;
  what: string;
  sql?: string;
  params?: unknown[];
}

export interface SwapOutcome {
  status: "approved" | "refused" | "error";
  swap_request_id: number | null;
  check: CheckResult | null;
  giver: { id: number; name: string } | null;
  taker: { id: number; name: string } | null;
  lock_wait_ms: number;
  steps: SwapStep[];
  error?: string;
}

export const LOCK_NAMESPACE = 4242;
export const LOCK_SQL = "SELECT pg_advisory_xact_lock($1, $2)";
export const REREAD_SQL = "SELECT id, worker_id, starts_at, ends_at, version FROM shifts WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE";
export const APPLY_SQL = "UPDATE shifts SET worker_id = $2, version = version + 1 WHERE id = $1";

export class SwapInputError extends Error {}

/**
 * One swap, one transaction, one connection.
 * 1. BEGIN
 * 2. take transaction-scoped advisory locks on both worker ids, lowest id first (no deadlocks)
 * 3. re-read the shifts FOR UPDATE and confirm who owns them now
 * 4. run the rest check against the committed schedule
 * 5. write the refusal or apply the swap, then COMMIT
 * A racing swap that touches either worker waits at step 2, then re-checks the new schedule.
 */
export async function performSwap(pool: PoolLike, input: SwapInput): Promise<SwapOutcome> {
  const steps: SwapStep[] = [];
  const t0 = performance.now();
  const mark = (what: string, sql?: string, params?: unknown[]) =>
    steps.push({ at_ms: Math.round(performance.now() - t0), what, sql, params });

  const { shiftAId, takerId, shiftBId = null } = input;
  if (!Number.isInteger(shiftAId) || !Number.isInteger(takerId)) throw new SwapInputError("Pick a shift and a coworker.");
  if (shiftBId !== null && !Number.isInteger(shiftBId)) throw new SwapInputError("That trade shift is not valid.");

  const client = await pool.connect();
  let lockWait = 0;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      // Who owns the shift right now? Read outside the lock, then confirm inside it.
      const pre = await client.query<any>("SELECT id, worker_id FROM shifts WHERE id = ANY($1::int[])", [[shiftAId, shiftBId].filter(Boolean)]);
      const a = pre.rows.find((r) => r.id === shiftAId);
      if (!a) throw new SwapInputError("That shift no longer exists. Reload the schedule.");
      const giverId: number = a.worker_id;
      if (shiftBId !== null) {
        const b = pre.rows.find((r) => r.id === shiftBId);
        if (!b) throw new SwapInputError("The shift you offered in trade no longer exists.");
        if (b.worker_id !== takerId) throw new SwapInputError("The trade shift does not belong to that coworker any more.");
      }
      if (giverId === takerId) throw new SwapInputError("That shift is already theirs.");

      await client.query("BEGIN");
      mark("BEGIN", "BEGIN");
      const lockIds = [giverId, takerId].sort((x, y) => x - y);
      const lockStart = performance.now();
      mark(`waiting for locks on workers ${lockIds.join(" and ")}`);
      for (const id of lockIds) await client.query(LOCK_SQL, [LOCK_NAMESPACE, id]);
      lockWait = Math.round(performance.now() - lockStart);
      mark(`got both locks after ${lockWait} ms`, LOCK_SQL, [LOCK_NAMESPACE, lockIds]);

      const ids = [shiftAId, shiftBId].filter((x): x is number => x !== null);
      const reread = await client.query<any>(REREAD_SQL, [ids]);
      mark("re-read the shifts inside the transaction", REREAD_SQL, [ids]);
      const nowA = reread.rows.find((r) => r.id === shiftAId);
      const nowB = shiftBId !== null ? reread.rows.find((r) => r.id === shiftBId) : null;
      const ownersMoved = !nowA || nowA.worker_id !== giverId || (shiftBId !== null && (!nowB || nowB.worker_id !== takerId));
      if (ownersMoved) {
        await client.query("ROLLBACK");
        mark("the shift changed hands while we waited, starting again", "ROLLBACK");
        continue;
      }

      const rule = (await savedRule(client)).hours;
      const moves = movesFor(shiftAId, giverId, takerId, shiftBId);
      const check = await runCheck(client, moves, rule);
      mark(check.allowed ? "rest check passed" : "rest check failed", CHECK_SQL, check.sql.params);

      if (input.holdMs && input.holdMs > 0 && lockWait < input.holdMs / 2) {
        // only the request that got the lock first holds it; the one that waited goes straight on
        await client.query("SELECT pg_sleep($1)", [input.holdMs / 1000]);
        mark(`held the lock for ${input.holdMs} ms so the other request has to wait`);
      }

      const names = await client.query<any>("SELECT id, name FROM workers WHERE id = ANY($1::int[])", [[giverId, takerId]]);
      const nameOf = (id: number) => names.rows.find((r) => r.id === id)?.name ?? `#${id}`;
      const simulation = input.source === "simulation";

      const req = await client.query<any>(
        `INSERT INTO swap_requests (shift_a_id, shift_b_id, giver_id, taker_id, requested_by, status, reason, is_simulation)
         VALUES ($1, $2, $3, $4, $3, $5, $6, $7) RETURNING id`,
        [shiftAId, shiftBId, giverId, takerId, check.allowed ? "approved" : "refused", check.allowed ? null : "rest", simulation],
      );
      const requestId: number = req.rows[0].id;

      if (check.allowed) {
        for (const m of moves) await client.query(APPLY_SQL, [m.shift_id, m.to_worker]);
        mark("applied the swap and bumped the shift version", APPLY_SQL, moves.map((m) => [m.shift_id, m.to_worker]));
      } else {
        const bad = check.rows.filter((r) => r.too_short || r.overlap);
        for (const r of bad) {
          await client.query(
            `INSERT INTO refusals (swap_request_id, worker_id, worker_name, prev_shift_end, next_shift_start,
                                   rest_hours, rule_hours, sql_text, sql_params, source)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [requestId, r.worker_id, r.worker_name, r.prev_shift_end, r.next_shift_start, r.rest_hours, rule, CHECK_SQL, JSON.stringify(check.sql.params), input.source],
          );
        }
        mark(`recorded the refusal (${bad.length} rest gap${bad.length === 1 ? "" : "s"})`, "INSERT INTO refusals ...");
      }
      await client.query("COMMIT");
      mark("COMMIT", "COMMIT");
      return {
        status: check.allowed ? "approved" : "refused",
        swap_request_id: requestId,
        check,
        giver: { id: giverId, name: nameOf(giverId) },
        taker: { id: takerId, name: nameOf(takerId) },
        lock_wait_ms: lockWait,
        steps,
      };
    }
    throw new SwapInputError("The schedule kept changing while we tried. Reload and try again.");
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
