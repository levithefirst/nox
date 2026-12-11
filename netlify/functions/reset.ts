import { getPool } from "../lib/db.js";
import { deployInfo, handle, json, methodNotAllowed, sandboxOnly } from "../lib/http.js";

// "Reset sandbox": restores the seeded schedule, swaps and refusals in this database branch only.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const info = deployInfo(context);
  const blocked = sandboxOnly(info, "Reset");
  if (blocked) return blocked;
  const { rows } = await getPool().query<any>("SELECT nox_reset_demo() AS result");
  return json({ reset: true, result: rows[0]?.result, context: info.context });
});
