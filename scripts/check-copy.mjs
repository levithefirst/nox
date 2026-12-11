// Copy lint. Fails on: em dash or en dash anywhere in tracked text, the British word for a schedule anywhere,
// banned marketing words in the UI, README and docs, and dashes in commit messages.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);
// Built from parts so this file does not trip its own check.
const BANNED = [
  "revolution" + "ize", "seam" + "less", "em" + "power", "un" + "lock", "ele" + "vate", "next" + "-gen", "cutting" + "-edge",
  "rob" + "ust", "lever" + "age", "game" + "-changing", "super" + "charge", "stream" + "line", "har" + "ness", "un" + "leash",
  "re" + "imagine", "inno" + "vative", "effort" + "less", "friction" + "less", "del" + "ve", "jour" + "ney",
];
const POWERED = new RegExp("powered by " + "AI", "i");
const UK_WORD = new RegExp("\\b" + "ro" + "ta" + "s?\\b", "i");

const files = execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => !/\.(jpg|jpeg|png|webp|woff2?|ico)$/i.test(f) && f !== "package-lock.json");

const problems = [];
for (const f of files) {
  let text;
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  const lines = text.split("\n");
  const copyFile = /^(src\/|index\.html|README\.md|docs\/|public\/)/.test(f);
  lines.forEach((line, i) => {
    const at = `${f}:${i + 1}`;
    if (line.includes(EM)) problems.push(`${at} em dash`);
    if (line.includes(EN)) problems.push(`${at} en dash`);
    if (UK_WORD.test(line)) problems.push(`${at} says "${"r" + "ota"}": use "schedule"`);
    if (copyFile && f !== "scripts/check-copy.mjs") {
      for (const w of BANNED) if (new RegExp(`\\b${w}`, "i").test(line)) problems.push(`${at} banned word "${w}"`);
      if (POWERED.test(line)) problems.push(`${at} "powered by AI"`);
    }
  });
}

let commits = "";
try {
  commits = execSync("git log --format=%H%n%B", { encoding: "utf8" });
} catch {
  /* no commits yet */
}
if (commits.includes(EM) || commits.includes(EN)) problems.push("a commit message contains an em or en dash");
if (UK_WORD.test(commits)) problems.push(`a commit message says "${"r" + "ota"}"`);

if (problems.length) {
  console.error(`copy lint: ${problems.length} problem(s)`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`copy lint: OK (${files.length} files and all commit messages checked: 0 em dashes, 0 en dashes, no "${"r" + "ota"}", no banned words)`);
