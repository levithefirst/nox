import { rowToTimes, validateRow, MAX_ROWS } from "../lib/ai.js";
import { CHECK_SQL, runCheck, savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, ipHash, json, methodNotAllowed, problem, readJson, takeRateLimit } from "../lib/http.js";
import { LOCK_NAMESPACE } from "../lib/swap.js";

// The confirm step. Only rows a person has checked reach this endpoint.
// Plain SQL in one transaction, then the same rest check as every swap.
// On the live site the transaction rolls back, so visitors cannot change the demo schedule.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const info = deployInfo(context);
  const body = await readJson(req);
  const raw = Array.isArray(body.rows) ? body.rows : [];
  if (!raw.length) return problem(400, "There are no rows to save. Add at least one shift.");
  if (raw.length > MAX_ROWS) return problem(400, `Confirm at most ${MAX_ROWS} shifts at a time.`);
  const rows = raw.map(validateRow);
  const bad = rows.findIndex((r: any) => r.problem);
  if (bad >= 0) return problem(400, `Row ${bad + 1}: ${rows[bad].problem}`);

  const pool = getPool();
  if (info.isProduction) {
    const ok = await takeRateLimit(pool, ipHash(context, req), "import", 20);
    if (!ok) return problem(429, "You've confirmed 20 imports this hour. Try again later.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rule = (await savedRule(client)).hours;
    const inserted: Array<{ id: number; worker_id: number; worker: string }> = [];
    const workerIds = new Map<string, number>();
    for (const row of rows) {
      const key = row.worker.toLowerCase();
      let wid = workerIds.get(key);
      if (!wid) {
        const found = await client.query<any>("SELECT id FROM workers WHERE lower(name) = $1 AND NOT is_simulation ORDER BY id LIMIT 1", [key]);
        wid = found.rows[0]?.id ?? (await client.query<any>("INSERT INTO workers (name) VALUES ($1) RETURNING id", [row.worker])).rows[0].id;
        workerIds.set(key, wid!);
      }
      await client.query("SELECT pg_advisory_xact_lock($1, $2)", [LOCK_NAMESPACE, wid]);
      const t = rowToTimes(row);
      const ins = await client.query<any>(
        "INSERT INTO shifts (worker_id, starts_at, ends_at, label) VALUES ($1, $2, $3, 'Imported') RETURNING id",
        [wid, t.starts_at, t.ends_at],
      );
      inserted.push({ id: ins.rows[0].id, worker_id: wid!, worker: row.worker });
    }
    // Same check: treat each new shift as "moved to" its own worker, so the gaps around it are tested.
    const moves = inserted.map((s) => ({ shift_id: s.id, to_worker: s.worker_id }));
    const check = await runCheck(client, moves, rule);
    const violations = check.rows.filter((r) => r.too_short || r.overlap);
    if (info.isProduction) {
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
    }
    return json({
      saved: !info.isProduction,
      inserted: inserted.length,
      rule,
      check,
      violations,
      sql: { text: CHECK_SQL, params: check.sql.params },
      note: info.isProduction
        ? "Checked inside a real transaction, then rolled back: the live site keeps the demo schedule. In the sandbox, confirmed shifts are saved."
        : `Saved ${inserted.length} shift${inserted.length === 1 ? "" : "s"}.`,
    });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});
