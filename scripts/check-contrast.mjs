// WCAG 2.1 contrast check for the token pairs the UI uses. Text >= 4.5:1, UI borders and focus >= 3:1.
import { readFileSync } from "node:fs";

const css = readFileSync("src/styles.css", "utf8");
const block = (sel) => {
  const m = css.match(new RegExp(sel.replace(/[[\]"]/g, "\\$&") + "\\s*\\{([^}]*)\\}"));
  return Object.fromEntries([...m[1].matchAll(/--nox-([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((x) => [x[1], x[2]]));
};
const themes = { light: block(':root,\n[data-theme="light"]'), dark: block('[data-theme="dark"]') };
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const TEXT = [
  ["ink", "bg"], ["ink", "surface"], ["ink", "surface-2"], ["muted", "bg"], ["muted", "surface"], ["muted", "surface-2"],
  ["accent", "bg"], ["accent", "surface"], ["accent-ink", "accent"], ["refuse-ink", "refuse"], ["legal-ink", "legal"],
  ["refuse", "surface"], ["refuse", "refuse-soft"], ["legal", "surface"], ["legal", "legal-soft"], ["warn", "surface"], ["warn", "warn-soft"],
  ["ink", "refuse-soft"], ["ink", "legal-soft"], ["ink", "warn-soft"], ["ink", "accent-soft"],
  ["code-ink", "code-bg"], ["code-kw", "code-bg"], ["code-str", "code-bg"], ["code-muted", "code-bg"], ["band-ink", "band"],
];
const UI = [["line-strong", "bg"], ["line-strong", "surface"], ["focus", "bg"], ["focus", "surface"], ["refuse", "bg"], ["legal", "bg"], ["warn", "bg"]];
let fails = 0;
for (const [name, t] of Object.entries(themes)) {
  for (const [list, min] of [[TEXT, 4.5], [UI, 3]]) {
    for (const [fg, bg] of list) {
      const r = ratio(t[fg], t[bg]);
      const ok = r >= min;
      if (!ok) fails++;
      console.log(`${ok ? "PASS" : "FAIL"} ${name.padEnd(5)} ${`${fg} on ${bg}`.padEnd(26)} ${r.toFixed(2)}:1 (min ${min})`);
    }
  }
}
console.log(`\n${fails} failures`);
process.exit(fails ? 1 : 0);
