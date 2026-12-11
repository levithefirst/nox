// Measures the Proof Line's [N]: apply every migration to an empty database, exactly as a deploy
// would, then count the seeded swap requests the real rest check refused.
// Usage: NOX_PROOF_DB_URL=postgres://... node scripts/proof-line-count.mjs [--write]
import { readdirSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.NOX_PROOF_DB_URL || "postgres://postgres:postgres@localhost:5432/nox_proof";
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
const dir = "netlify/database/migrations";
const applied = [];
for (const m of readdirSync(dir).sort()) {
  const f = join(dir, m, "migration.sql");
  if (!existsSync(f)) continue;
  await client.query(readFileSync(f, "utf8"));
  applied.push(m);
}
const counts = (
  await client.query(`SELECT
    (SELECT count(*) FROM workers WHERE is_seeded AND NOT is_simulation)::int AS people,
    (SELECT count(DISTINCT date_trunc('day', starts_at)) FROM shifts WHERE NOT is_simulation)::int AS days,
    (SELECT count(*) FROM swap_requests WHERE is_seeded)::int AS requests,
    (SELECT count(*) FROM swap_requests WHERE is_seeded AND status = 'refused')::int AS refused,
    (SELECT count(*) FROM swap_requests WHERE is_seeded AND status = 'approved')::int AS approved,
    (SELECT min_rest_hours FROM rules WHERE id = 1)::text AS rule`)
).rows[0];
const detail = (
  await client.query(`SELECT r.swap_request_id AS swap, r.worker_name AS worker,
      to_char(r.prev_shift_end AT TIME ZONE 'Europe/London', 'Dy DD Mon HH24:MI') AS prev_end,
      to_char(r.next_shift_start AT TIME ZONE 'Europe/London', 'Dy DD Mon HH24:MI') AS next_start,
      r.rest_hours::text AS rest
    FROM refusals r WHERE r.source = 'seed' ORDER BY r.swap_request_id, r.rest_hours`)
).rows;
await client.end();

const out = [
  `migrations applied: ${applied.join(", ")}`,
  `people: ${counts.people}, days with shifts: ${counts.days}, rule: ${counts.rule} hours`,
  `seeded swap requests: ${counts.requests}, approved: ${counts.approved}, refused: ${counts.refused}`,
  "",
  "swap | worker | previous shift ends | next shift starts | rest hours",
  ...detail.map((d) => `${String(d.swap).padStart(4)} | ${d.worker.padEnd(6)} | ${d.prev_end} | ${d.next_start} | ${d.rest}`),
].join("\n");
console.log(out);

if (process.argv.includes("--write")) {
  mkdirSync("docs", { recursive: true });
  writeFileSync(
    "docs/proof-line.md",
    `# Proof Line: measured, not typed

The Proof Line's seeded number comes from running the 40 seeded swap requests through the same rest check the app uses (\`nox_check_swap\`), in order, inside \`nox_reset_demo()\`. Swaps that pass are applied before the next one is checked, so later requests see the schedule as it would really be.

**Measured result: ${counts.refused} of ${counts.requests} seeded swap requests refused.**

Proof Line, with the measured number:

> Proof Line: Seeded demo data: a 30-day schedule, ${counts.people} people, ${counts.requests} swap requests, ${counts.refused} refused for breaking the 11-hour rest rule, each showing both shift times so you can re-check it by subtracting. Live refusals from real visits are counted separately on the site: [count] as of [date].

The live count only exists once real people use the deployed site, so \`[count]\` and \`[date]\` stay as placeholders here. The site reads the live number from Postgres on page load (\`refusals.source = 'live'\`).

A refused request can have more than one row below when both workers would break the rule. Negative rest means the two shifts overlap. Times are UK time (GMT in this window).

## How to reproduce

\`\`\`sh
createdb nox_proof
NOX_PROOF_DB_URL=postgres://postgres:postgres@localhost:5432/nox_proof node scripts/proof-line-count.mjs
\`\`\`

## Command output

\`\`\`text
$ node scripts/proof-line-count.mjs --write
${out}
\`\`\`
`,
  );
  console.log("\nwrote docs/proof-line.md");
}
