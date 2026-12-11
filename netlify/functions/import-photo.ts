import {
  cacheGet,
  cachePut,
  callGateway,
  dailyCap,
  DEFAULT_MODEL,
  GatewayUnavailable,
  MAX_UPLOAD_BYTES,
  parseModelOutput,
  PER_IP_PER_HOUR,
  sha256,
  sniffImage,
  takeDailyBudget,
} from "../lib/ai.js";
import { getPool } from "../lib/db.js";
import { handle, ipHash, json, methodNotAllowed, problem, takeRateLimit } from "../lib/http.js";

const MB = (MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0);

// POST the image bytes as the body. Every guardrail runs before any AI call.
export default handle(async (req, context) => {
  if (req.method !== "POST") return methodNotAllowed("POST");

  // 1. Size, before reading the body when the client tells us.
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > MAX_UPLOAD_BYTES) return problem(413, `That photo is over ${MB} MB. Take a smaller photo, or crop it to the schedule.`);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) return problem(400, "That file is empty. Pick a photo of a paper schedule.");
  if (bytes.length > MAX_UPLOAD_BYTES) return problem(413, `That photo is over ${MB} MB. Take a smaller photo, or crop it to the schedule.`);

  // 2. Type, by magic bytes.
  const mime = sniffImage(bytes);
  if (!mime) return problem(415, "Nox reads PNG, JPEG or WebP photos only. That file is something else.");

  // 3. Cache by the hash of the bytes: the same photo never costs a second call.
  const pool = getPool();
  const hash = sha256(bytes);
  const cached = await cacheGet(pool, hash);
  if (cached) return json({ result: cached, cached: true, ai_calls: 0, hash });

  // 4. Per-IP limit, then the global daily circuit breaker.
  const ip = ipHash(context, req);
  const underIp = await takeRateLimit(pool, ip, "ai", PER_IP_PER_HOUR);
  if (!underIp) {
    return problem(429, `You've read ${PER_IP_PER_HOUR} photos this hour. Try a sample photo, or type the shifts in.`, { fallback: "samples" });
  }
  const cap = dailyCap();
  if (!(await takeDailyBudget(pool, cap))) {
    return json({
      result: null,
      capped: true,
      ai_calls: 0,
      note: `Nox reads up to ${cap} new photos a day to keep the demo free to run, and today's are used up. The sample photos still work, and you can type the shifts in.`,
    });
  }

  // 5. One call through Netlify AI Gateway. Temperature 0, 800 tokens max.
  const model = process.env.NOX_AI_MODEL || DEFAULT_MODEL;
  let text: string;
  try {
    text = await callGateway(bytes, mime, model);
  } catch (err) {
    if (err instanceof GatewayUnavailable) {
      return problem(503, "The AI Gateway is not available here. It works on the deployed site. Try a sample photo, or type the shifts in.", { fallback: "samples" });
    }
    console.error("gateway error", (err as Error).message);
    return problem(502, "The photo reader did not answer. Try again in a minute, or type the shifts in.", { fallback: "manual" });
  }
  const result = parseModelOutput(text);
  await cachePut(pool, hash, model, result);
  return json({ result, cached: false, ai_calls: 1, hash, model });
});
