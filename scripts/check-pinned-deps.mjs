// Every dependency pinned to an exact version, and the lockfile committed.
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const problems = [];
for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
  for (const [name, v] of Object.entries(pkg[field] ?? {})) {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v)) problems.push(`${field}.${name} = "${v}" is not an exact version`);
  }
}
if (!existsSync("package-lock.json")) problems.push("package-lock.json is missing");
else {
  const tracked = execSync("git ls-files package-lock.json", { encoding: "utf8" }).trim();
  if (!tracked) problems.push("package-lock.json is not committed");
}
if (problems.length) {
  console.error(`pinned-deps check: ${problems.length} problem(s)`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
const n = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
console.log(`pinned-deps check: OK (${n} dependencies, all exact; package-lock.json committed)`);
