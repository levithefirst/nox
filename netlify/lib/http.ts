import { createHash } from "node:crypto";
import { databaseLabel } from "./db.js";
import { SwapInputError } from "./swap.js";

export interface MinimalContext {
  deploy?: { context?: string; branch?: string | null };
  ip?: string;
}

export interface DeployInfo {
  context: string;
  branch: string | null;
  isProduction: boolean;
  isSandbox: boolean;
  database: string;
}

/**
 * Where is this request running? Netlify tells each function its deploy context:
 * "production", "deploy-preview", "branch-deploy" or "dev" under netlify dev.
 * Only production is locked down. NOX_CONTEXT_OVERRIDE lets you rehearse production
 * locally, and is ignored anywhere but local dev.
 */
export function deployInfo(context?: MinimalContext): DeployInfo {
  let ctx = context?.deploy?.context || process.env.CONTEXT || "dev";
  if (ctx === "dev" && process.env.NOX_CONTEXT_OVERRIDE) ctx = process.env.NOX_CONTEXT_OVERRIDE;
  const branch = (context?.deploy as any)?.branch ?? process.env.BRANCH ?? process.env.HEAD ?? null;
  return {
    context: ctx,
    branch,
    isProduction: ctx === "production",
    isSandbox: ctx === "deploy-preview" || ctx === "branch-deploy",
    database: databaseLabel(),
  };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export function problem(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return json({ error: message, ...extra }, status);
}

export function ipHash(context?: MinimalContext, req?: Request): string {
  const ip = context?.ip || req?.headers.get("x-nf-client-connection-ip") || req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const salt = process.env.NOX_IP_SALT || "nox-rest-guard";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

export async function readJson<T = any>(req: Request): Promise<T> {
  const len = Number(req.headers.get("content-length") || "0");
  if (len > 64 * 1024) throw new SwapInputError("That request is too large.");
  try {
    return (await req.json()) as T;
  } catch {
    throw new SwapInputError("The request body was not valid JSON.");
  }
}

/** Wrap a handler so every failure becomes a plain-words JSON error. */
export function handle(fn: (req: Request, context: MinimalContext) => Promise<Response>) {
  return async (req: Request, context: MinimalContext) => {
    try {
      return await fn(req, context);
    } catch (err: any) {
      if (err instanceof SwapInputError) return problem(400, err.message);
      console.error("nox error", err?.message || err);
      const msg = String(err?.message || "");
      if (msg.includes("MissingDatabaseConnection") || msg.includes("not been configured to use Netlify Database") || err?.code === "ECONNREFUSED") {
        return problem(503, "The database is not reachable right now. If you are running locally, start it with netlify dev.");
      }
      if (err?.code === "55P03" || err?.code === "57014") {
        return problem(503, "Another change was holding the schedule for too long. Try again in a moment.");
      }
      return problem(500, "Something went wrong on our side. Your change was not saved. Try again.");
    }
  };
}

export function methodNotAllowed(allowed: string): Response {
  return new Response(JSON.stringify({ error: `Use ${allowed} for this endpoint.` }), {
    status: 405,
    headers: { allow: allowed, "content-type": "application/json" },
  });
}

export function sandboxOnly(info: DeployInfo, what: string): Response | null {
  if (info.isProduction) {
    return problem(403, `${what} only works in the sandbox, so the live site keeps the demo schedule. Open "Try to break it" to do this.`, {
      context: info.context,
    });
  }
  return null;
}

/** Fixed-window counter in Postgres. Returns true if the call is allowed. */
export async function takeRateLimit(
  db: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[] }> },
  ip: string,
  bucket: string,
  limit: number,
  windowSeconds = 3600,
): Promise<boolean> {
  const { rows } = await db.query(
    `INSERT INTO rate_limits (ip_hash, bucket, window_start, calls)
     VALUES ($1, $2, to_timestamp(floor(extract(epoch FROM now()) / $3) * $3), 1)
     ON CONFLICT (ip_hash, bucket, window_start)
     DO UPDATE SET calls = rate_limits.calls + 1
     WHERE rate_limits.calls < $4
     RETURNING calls`,
    [ip, bucket, windowSeconds, limit],
  );
  return rows.length > 0;
}
