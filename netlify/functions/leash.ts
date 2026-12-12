import { DEFAULT_MODEL, GatewayUnavailable, dailyCap, gatewayAvailable, gatewayChat, takeDailyBudget } from "../lib/ai.js";
import { savedRule } from "../lib/check.js";
import { getPool } from "../lib/db.js";
import { deployInfo, handle, ipHash, json, methodNotAllowed, problem, readJson, takeRateLimit } from "../lib/http.js";
import {
  LEASH_PER_IP_PER_HOUR,
  LeashStop,
  MAX_PROMPT_CHARS,
  agentSystemPrompt,
  cleanPrompt,
  parsePlan,
  runLeash,
  scheduleForAgent,
  storedProposer,
  type Proposer,
} from "../lib/leash.js";

async function liveCalls(db: { query: (t: string) => Promise<{ rows: any[] }> }): Promise<number> {
  const { rows } = await db.query("SELECT coalesce(sum(calls), 0) AS n FROM ai_usage");
  return Number(rows[0]?.n ?? 0);
}

// The Leash. POST /api/leash
//   { scenario: "ben-friday-close" }  a stored plan: 0 AI credits, every rest check live in Postgres.
//   { prompt: "..." }                  live: Netlify AI Gateway proposes, Postgres vetoes, up to 3 rounds.
// Nothing here writes to the schedule. A verified plan is applied by a person, through POST /api/chain.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");
  const body = await readJson(req);
  const info = deployInfo(context);
  const pool = getPool();
  const ip = ipHash(context, req);
  const rule = (await savedRule(pool)).hours;

  if (typeof body.scenario === "string") {
    if (info.isProduction && !(await takeRateLimit(pool, ip, "leash-stored", 60))) {
      return problem(429, "You've run the stored scenarios 60 times this hour. Try again later.");
    }
    const stored = await storedProposer(pool, body.scenario);
    if (!stored) return problem(404, "That scenario is not stored here.");
    const result = await runLeash(pool, { proposer: stored.proposer, rule, mode: "stored", prompt: stored.scenario.prompt, scenario: stored.scenario });
    return json({ leash: result, ai_live_calls: await liveCalls(pool), context: info.context });
  }

  const prompt = cleanPrompt(body.prompt);
  if (!prompt) return problem(400, `Describe the swap you need in 8 to ${MAX_PROMPT_CHARS} characters.`);
  // Say so before spending anything if this deploy has no AI Gateway.
  if (!gatewayAvailable()) {
    return problem(503, "The AI Gateway is not available here. It works on the deployed site. The three stored scenarios still work.", { fallback: "stored" });
  }
  if (!(await takeRateLimit(pool, ip, "leash", LEASH_PER_IP_PER_HOUR))) {
    return problem(429, `You've sent ${LEASH_PER_IP_PER_HOUR} prompts this hour. The stored scenarios still work.`, { fallback: "stored" });
  }

  const model = process.env.NOX_AI_MODEL || DEFAULT_MODEL;
  const cap = dailyCap();
  const { team, schedule } = await scheduleForAgent(pool);
  const system = agentSystemPrompt(rule, team, schedule);
  const proposer: Proposer = async (_round, history) => {
    // Every round is one AI Gateway call, and every call counts against the daily cap.
    if (!(await takeDailyBudget(pool, cap))) throw new LeashStop("Today's AI Gateway calls are used up. The stored scenarios still work.");
    let text: string;
    try {
      text = await gatewayChat([{ role: "system", content: system }, { role: "user", content: prompt }, ...history], model);
    } catch (err) {
      if (err instanceof GatewayUnavailable) throw new LeashStop("The AI Gateway is not available here.");
      console.error("leash gateway error", (err as Error).message);
      throw new LeashStop("The AI Gateway did not answer. Try again in a minute, or run a stored scenario.");
    }
    const plan = parsePlan(text);
    return { ...plan, raw: text };
  };
  const result = await runLeash(pool, { proposer, rule, mode: "live", prompt });
  return json({ leash: result, ai_live_calls: await liveCalls(pool), model, context: info.context });
});
