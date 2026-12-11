import { countsFrom, functionSource, findHero, loadCountsRaw, loadHeatmap, loadRefusals, loadWorkers, primitiveStats } from "../lib/board.js";
import { savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, json, methodNotAllowed } from "../lib/http.js";

// Everything the first screen needs, in one request, on page load only.
export default handle(async (req, context) => {
  if (req.method !== "GET") return methodNotAllowed("GET");
  const pool = getPool();
  const rule = await savedRule(pool);
  const [hero, heatmap, raw, refusals, workers, fnSource] = await Promise.all([
    findHero(pool, rule.hours),
    loadHeatmap(pool),
    loadCountsRaw(pool),
    loadRefusals(pool),
    loadWorkers(pool),
    functionSource(pool),
  ]);
  return json({
    deploy: deployInfo(context),
    rule,
    hero,
    heatmap,
    counts: countsFrom(raw),
    primitive: primitiveStats(raw),
    refusals,
    workers,
    function_source: fnSource,
  });
});
