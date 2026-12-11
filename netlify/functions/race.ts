import { runRace } from "../lib/board.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, ipHash, json, methodNotAllowed, problem, takeRateLimit } from "../lib/http.js";

// "Simulate Race Condition": two swaps, two connections, the same moment.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const info = deployInfo(context);
  const pool = getPool();
  const ok = await takeRateLimit(pool, ipHash(context, req), "race", 20);
  if (!ok) return problem(429, "You've run the race 20 times this hour. Try again later.");
  // On production the race keeps no records, so the live data ends exactly as it started.
  const result = await runRace(pool, { keepRecords: !info.isProduction });
  return json({ race: result, context: info.context });
});
