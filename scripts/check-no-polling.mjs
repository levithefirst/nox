// No-polling lint. Netlify Database sleeps after 5 idle minutes; nothing here may keep it awake.
// Fails on: setInterval anywhere, a setTimeout whose callback calls fetch or the API,
// requestAnimationFrame loops that fetch, scheduled or background functions.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "netlify/functions", "netlify/lib"];
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = ROOTS.filter(existsSync).flatMap(walk).filter((f) => /\.(t|j)sx?$|\.mts$/.test(f));
const problems = [];

for (const f of files) {
  const text = readFileSync(f, "utf8");
  const code = text.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  if (/\bsetInterval\s*\(/.test(code)) problems.push(`${f}: setInterval`);
  for (const m of code.matchAll(/\bsetTimeout\s*\(/g)) {
    const window = code.slice(m.index, m.index + 400);
    if (/fetch\s*\(|\/api\/|getJson|postJson|postBytes|load\s*\(/.test(window)) problems.push(`${f}: setTimeout that calls the API`);
  }
  for (const m of code.matchAll(/\brequestAnimationFrame\s*\(/g)) {
    const window = code.slice(m.index, m.index + 400);
    if (/fetch\s*\(|\/api\//.test(window)) problems.push(`${f}: requestAnimationFrame that calls the API`);
  }
  if (/\bschedule\s*:\s*["'`]/.test(code) || /\bschedule\s*\(/.test(code)) problems.push(`${f}: scheduled function`);
  if (/-background\.(t|j)s$/.test(f)) problems.push(`${f}: background function`);
}

const toml = readFileSync("netlify.toml", "utf8");
if (/\bschedule\s*=/.test(toml)) problems.push("netlify.toml: scheduled function");

if (problems.length) {
  console.error(`no-polling lint: ${problems.length} problem(s)`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`no-polling lint: OK (${files.length} files: no setInterval, no timer that calls the API, no scheduled or background functions)`);
