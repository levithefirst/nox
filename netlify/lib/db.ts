import { getDatabase } from "@netlify/database";
import pg from "pg";

// Pool type shared by @netlify/database (pg.Pool or the Neon Pool) and plain pg in tests.
// Both give us pool.connect() -> one client, so BEGIN ... COMMIT runs on one connection.
export interface Queryable {
  query<R = any>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}
export interface PoolClientLike extends Queryable {
  release(err?: unknown): void;
}
export interface PoolLike extends Queryable {
  connect(): Promise<PoolClientLike>;
}

let pool: PoolLike | null = null;

export function getPool(): PoolLike {
  if (pool) return pool;
  // Tests and scripts can point at any Postgres with NOX_DB_URL.
  const override = process.env.NOX_DB_URL;
  if (override) {
    pool = new pg.Pool({ connectionString: override, max: 6 }) as unknown as PoolLike;
  } else {
    pool = getDatabase().pool as unknown as PoolLike;
  }
  return pool;
}

export function setPoolForTests(p: PoolLike | null) {
  pool = p;
}

/** A short, non-secret label for the database this deploy talks to. */
export function databaseLabel(): string {
  try {
    const url = process.env.NOX_DB_URL || process.env.NETLIFY_DB_URL || "";
    if (!url) return "unknown";
    const u = new URL(url);
    const host = u.hostname;
    if (host === "localhost" || host === "127.0.0.1") return `local (${u.pathname.replace("/", "") || "postgres"})`;
    // Hosted endpoints look like ep-name-123456.region...; the first label names the branch endpoint.
    return host.split(".")[0];
  } catch {
    return "unknown";
  }
}
