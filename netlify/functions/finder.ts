import { findLegalSwaps } from "../lib/board.js";
import { parseRule, savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { handle, json, methodNotAllowed, problem, readJson } from "../lib/http.js";

// "Find me a legal swap tonight": one SQL query, only coworkers who keep both of you legal.
export default handle(async (req) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const body = await readJson(req);
  const shiftId = Number(body.shiftId);
  if (!Number.isInteger(shiftId)) return problem(400, "Pick the shift you want to hand over.");
  const pool = getPool();
  const rule = body.rule === undefined ? (await savedRule(pool)).hours : parseRule(body.rule);
  if (rule === null) return problem(400, "Set the rest rule between 0 and 24 hours.");
  const result = await findLegalSwaps(pool, shiftId, rule);
  return json({ rule, ...result });
});
