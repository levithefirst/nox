import { applyChain, findChain, restoreChainScenario, validateMoves } from "../lib/chain.js";
import { parseRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, ipHash, json, methodNotAllowed, problem, readJson, sandboxOnly, takeRateLimit } from "../lib/http.js";

// Swap chains. POST /api/chain
//   { action: "find", shiftId?, rule? }  a recursive SQL search for a legal 3 or 4 person rotation. Reads only.
//   { action: "apply", moves }           the whole plan in one transaction. On production: verified, then rolled back.
//   { action: "restore" }                sandbox only: put the chain demo team back.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const body = await readJson(req);
  const info = deployInfo(context);
  const pool = getPool();
  const action = body.action ?? "find";

  if (action === "find") {
    if (info.isProduction && !(await takeRateLimit(pool, ipHash(context, req), "chain-find", 60))) {
      return problem(429, "You've searched for chains 60 times this hour. Try again later.");
    }
    const rule = body.rule === undefined ? undefined : parseRule(body.rule);
    if (rule === null) return problem(400, "Set the rest rule between 0 and 24 hours.");
    const shiftId = body.shiftId === undefined || body.shiftId === null ? null : Number(body.shiftId);
    if (shiftId !== null && !Number.isInteger(shiftId)) return problem(400, "That shift is not valid.");
    const chain = await findChain(pool, { shiftId, rule });
    return json({ chain, context: info.context });
  }

  if (action === "apply") {
    const moves = validateMoves(body.moves);
    if (info.isProduction && !(await takeRateLimit(pool, ipHash(context, req), "chain", 30))) {
      return problem(429, "You've applied 30 plans this hour. Open the sandbox to keep going.");
    }
    // Production keeps the demo schedule: the whole transaction runs, locks and checks included, then rolls back.
    const outcome = await applyChain(pool, { moves, commit: !info.isProduction });
    return json({ outcome, context: info.context });
  }

  if (action === "restore") {
    const blocked = sandboxOnly(info, "Putting the chain team back");
    if (blocked) return blocked;
    await restoreChainScenario(pool);
    return json({ restored: true, context: info.context });
  }

  return problem(400, 'Use action "find", "apply" or "restore".');
});
