import { getPool } from "../lib/db.js";
import { deployInfo, handle, json, methodNotAllowed, problem, readJson, sandboxOnly } from "../lib/http.js";
import { LOCK_NAMESPACE } from "../lib/swap.js";

// Sandbox only: edit or delete a shift. Takes the same worker lock as a swap.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const info = deployInfo(context);
  const blocked = sandboxOnly(info, "Editing shifts");
  if (blocked) return blocked;
  const body = await readJson(req);
  const id = Number(body.id);
  if (!Number.isInteger(id)) return problem(400, "Pick a shift first.");
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cur = await client.query<any>("SELECT worker_id FROM shifts WHERE id = $1", [id]);
    if (!cur.rows[0]) {
      await client.query("ROLLBACK");
      return problem(404, "That shift no longer exists. Reload the schedule.");
    }
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [LOCK_NAMESPACE, cur.rows[0].worker_id]);
    if (body.action === "delete") {
      await client.query("DELETE FROM shifts WHERE id = $1", [id]);
    } else if (body.action === "update") {
      const starts = new Date(body.starts_at);
      const ends = new Date(body.ends_at);
      if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime())) {
        await client.query("ROLLBACK");
        return problem(400, "Enter a start and an end time.");
      }
      if (ends <= starts) ends.setUTCDate(ends.getUTCDate() + 1); // crosses midnight
      if (ends.getTime() - starts.getTime() > 16 * 3600 * 1000) {
        await client.query("ROLLBACK");
        return problem(400, "A shift can be at most 16 hours long.");
      }
      await client.query("UPDATE shifts SET starts_at = $2, ends_at = $3, version = version + 1 WHERE id = $1", [id, starts.toISOString(), ends.toISOString()]);
    } else {
      await client.query("ROLLBACK");
      return problem(400, "Choose edit or delete.");
    }
    await client.query("COMMIT");
    return json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
});
