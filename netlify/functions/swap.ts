import { getPool } from "../lib/db.js";
import { deployInfo, handle, ipHash, json, methodNotAllowed, problem, readJson, takeRateLimit } from "../lib/http.js";
import { performSwap } from "../lib/swap.js";

// A real swap: one transaction, advisory locks on both workers, rest check, then write.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const body = await readJson(req);
  const info = deployInfo(context);
  const pool = getPool();
  if (info.isProduction) {
    const ok = await takeRateLimit(pool, ipHash(context, req), "swap", 30);
    if (!ok) return problem(429, "You've made 30 swaps this hour. Take a break, or open the sandbox to keep going.");
  }
  const outcome = await performSwap(pool, {
    shiftAId: Number(body.shiftId),
    takerId: Number(body.takerId),
    shiftBId: body.shiftBId ? Number(body.shiftBId) : null,
    source: "live",
  });
  return json({ outcome });
});
