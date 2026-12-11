import { functionSource, findHero, loadCounts, loadHeatmap, loadRefusals, loadWorkers } from "../lib/board.js";
import { savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, json, methodNotAllowed } from "../lib/http.js";

// Everything the first screen needs, in one request, on page load only.
export default handle(async (req, context) => {
  if (req.method !== "GET") return methodNotAllowed("GET");
  const pool = getPool();
  const rule = await savedRule(pool);
  const [hero, heatmap, counts, refusals, workers, fnSource] = await Promise.all([
    findHero(pool, rule.hours),
    loadHeatmap(pool),
    loadCounts(pool),
    loadRefusals(pool),
    loadWorkers(pool),
    functionSource(pool),
  ]);
  return json({ deploy: deployInfo(context), rule, hero, heatmap, counts, refusals, workers, function_source: fnSource });
});
