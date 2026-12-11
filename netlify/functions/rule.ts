import { parseRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, json, methodNotAllowed, problem, readJson, sandboxOnly } from "../lib/http.js";

// Sandbox only: save the rest rule that real swaps are checked against.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const info = deployInfo(context);
  const blocked = sandboxOnly(info, "Saving the rule");
  if (blocked) return blocked;
  const body = await readJson(req);
  const hours = parseRule(body.hours);
  if (hours === null) return problem(400, "Set the rest rule between 0 and 24 hours.");
  await getPool().query("UPDATE rules SET min_rest_hours = $1 WHERE id = 1", [hours]);
  return json({ hours });
});
