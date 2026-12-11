import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { setPoolForTests, type PoolLike } from "../netlify/lib/db.js";

export const TEST_DB_URL = process.env.NOX_TEST_DB_URL || "postgres://postgres:postgres@localhost:5432/nox_test";
const MIGRATIONS = join(import.meta.dirname, "..", "netlify", "database", "migrations");

let pool: pg.Pool | null = null;

/** Fresh schema, every migration applied in order, exactly as Netlify would. */
export async function freshDatabase(): Promise<PoolLike> {
  const admin = new pg.Client({ connectionString: TEST_DB_URL });
  await admin.connect();
  await admin.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  for (const dir of readdirSync(MIGRATIONS).sort()) {
    const file = join(MIGRATIONS, dir, "migration.sql");
    if (existsSync(file)) await admin.query(readFileSync(file, "utf8"));
  }
  await admin.end();
  if (!pool) pool = new pg.Pool({ connectionString: TEST_DB_URL, max: 8 });
  setPoolForTests(pool as unknown as PoolLike);
  process.env.NOX_DB_URL = TEST_DB_URL;
  return pool as unknown as PoolLike;
}

export async function closePool() {
  if (pool) await pool.end();
  pool = null;
  setPoolForTests(null);
}

/** Small private team for edge-case tests, so the seeded data cannot hide a bug. */
export async function addWorker(db: PoolLike, name: string): Promise<number> {
  const { rows } = await db.query<any>("INSERT INTO workers (name) VALUES ($1) RETURNING id", [name]);
  return rows[0].id;
}

export async function addShift(db: PoolLike, workerId: number, starts: string, ends: string, label = "Shift"): Promise<number> {
  const { rows } = await db.query<any>(
    "INSERT INTO shifts (worker_id, starts_at, ends_at, label) VALUES ($1, $2, $3, $4) RETURNING id",
    [workerId, starts, ends, label],
  );
  return rows[0].id;
}
