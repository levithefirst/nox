import { topLegalSwap } from "../lib/board.js";
import { movesFor, parseRule, runCheck, savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { runPlainCheck } from "../lib/plain.js";
import { handle, json, methodNotAllowed, problem, readJson } from "../lib/http.js";

// A what-if rest check. Reads only: nothing is written.
export default handle(async (req) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const body = await readJson(req);
  const shiftId = Number(body.shiftId);
  const takerId = Number(body.takerId);
  const shiftBId = body.shiftBId ? Number(body.shiftBId) : null;
  if (!Number.isInteger(shiftId) || !Number.isInteger(takerId)) return problem(400, "Pick a shift and a coworker to check.");
  const pool = getPool();
  const rule = body.rule === undefined ? (await savedRule(pool)).hours : parseRule(body.rule);
  if (rule === null) return problem(400, "Set the rest rule between 0 and 24 hours.");
  const { rows } = await pool.query<any>("SELECT worker_id FROM shifts WHERE id = $1", [shiftId]);
  if (!rows[0]) return problem(404, "That shift no longer exists. Reload the schedule.");
  const moves = movesFor(shiftId, rows[0].worker_id, takerId, shiftBId);
  // Nox's rest check, and what a plain swap app would check (overlap only), side by side.
  // With topLegal: true it also folds in the best legal swap for this shift (same SQL as the finder), so the
  // rule presets on the dial stay one request each.
  const [check, plain, topLegal] = await Promise.all([
    runCheck(pool, moves, rule),
    runPlainCheck(pool, moves),
    body.topLegal === true ? topLegalSwap(pool, shiftId, rule) : Promise.resolve(undefined),
  ]);
  return json(topLegal === undefined ? { check, plain } : { check, plain, topLegal });
});
