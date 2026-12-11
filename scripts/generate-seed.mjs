// Generates netlify/database/migrations/<ts>_seed_demo/migration.sql.
// The output is deterministic: same script, same seed, same SQL.
// Run: node scripts/generate-seed.mjs
import { writeFileSync, mkdirSync } from "node:fs";

const OUT_DIR = "netlify/database/migrations/20261211090100_seed_demo";
const START = Date.UTC(2026, 11, 14); // Mon 14 Dec 2026. Europe/London is UTC+0 all window.
const DAYS = 30;
const HOUR = 3600 * 1000;

const TYPES = {
  O: { label: "Open", start: 7, end: 15 },
  D: { label: "Day", start: 10, end: 18 },
  M: { label: "Mid", start: 11, end: 19 },
  C: { label: "Close", start: 15, end: 23 },
  N: { label: "Night", start: 23, end: 31 },
};

// Weekly cyclic templates, Monday first. Every cyclic transition is legal at 11 hours.
const T = {
  T1: "OOOOO--",
  T2: "CCCCC--",
  T3: "MM--MMM",
  T4: "--NNNN-",
  T5: "DDD--DD",
  T6: "-OOMMC-",
};
const rot = (s, k) => s.slice(s.length - k) + s.slice(0, s.length - k);

// [name, template, rotation]
const TEAM = [
  ["Ana", "T1", 1],
  ["Ben", "T2", 0],
  ["Carla", "T2", 2],
  ["Dev", "T3", 0],
  ["Eli", "T3", 3],
  ["Fatima", "T4", 0],
  ["Gus", "T4", 3],
  ["Hana", "T5", 0],
  ["Ivo", "T5", 4],
  ["Jo", "T6", 0],
  ["Kofi", "T6", 2],
  ["Lena", "T1", 0],
];

// Hand-placed real-world mistakes so the heatmap has something to show on load.
// [name, dayIndex, type or "-"]
const OVERRIDES = [
  ["Lena", 6, "C"], // Sunday close, Monday open: 8h
  ["Jo", 7, "C"], // close then open: 8h
  ["Kofi", 9, "C"], // close then open: 8h
  ["Ana", 21, "C"], // close then open: 8h
  ["Hana", 18, "C"], // close then Day at 10:00: exactly 11h, legal but tight
  ["Ivo", 8, "C"], // close then Day at 10:00: exactly 11h
];

const team = TEAM.map(([name, t, r]) => {
  const week = rot(T[t], r);
  const days = Array.from({ length: DAYS }, (_, d) => week[d % 7]);
  return { name, days };
});
for (const [name, d, type] of OVERRIDES) {
  team.find((w) => w.name === name).days[d] = type;
}

const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "+00");
const shifts = [];
let id = 0;
team.forEach((w, wi) => {
  w.days.forEach((code, d) => {
    if (code === "-") return;
    const t = TYPES[code];
    const base = START + d * 24 * HOUR;
    shifts.push({
      id: ++id,
      worker: wi + 1,
      starts: base + t.start * HOUR,
      ends: base + t.end * HOUR,
      label: t.label,
      tag: w.name === "Ben" && d === 0 ? "hero" : null,
    });
  });
});

// Race demo workers, kept apart from the 12-person schedule.
const SIM = [
  { name: "Rae", shifts: [[0, "C"]] },
  { name: "Sol", shifts: [[1, "O"]] },
  { name: "Tam", shifts: [[4, "D"]] },
];
const simShifts = [];
SIM.forEach((w, i) => {
  for (const [d, code] of w.shifts) {
    const t = TYPES[code];
    const base = START + d * 24 * HOUR;
    simShifts.push({
      id: ++id,
      worker: 13 + i,
      starts: base + t.start * HOUR,
      ends: base + t.end * HOUR,
      label: t.label,
      tag: `race-${w.name.toLowerCase()}`,
    });
  }
});

// Report the seeded schedule's own gaps so the generator can be tuned by eye.
const gapsReport = [];
team.forEach((w, wi) => {
  const mine = shifts.filter((s) => s.worker === wi + 1).sort((a, b) => a.starts - b.starts);
  for (let i = 1; i < mine.length; i++) {
    const h = (mine[i].starts - mine[i - 1].ends) / HOUR;
    if (h < 12) gapsReport.push(`${w.name} ${new Date(mine[i].starts).toISOString().slice(0, 16)} rest ${h}h`);
  }
});

// 40 seeded swap requests. Each shift is used at most once, so the giver never changes underneath a request.
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261214);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const used = new Set(shifts.filter((s) => s.tag === "hero").map((s) => s.id));
// Keep seeded swaps off the hand-placed mistakes (and the shift after each), so the heatmap shows them on load.
for (const [name, d] of OVERRIDES) {
  const wi = TEAM.findIndex(([n]) => n === name) + 1;
  for (const s of shifts) if (s.worker === wi && [d, d + 1].includes(Math.floor((s.starts - START) / (24 * HOUR)))) used.add(s.id);
}
// keep the hero pair (Ana, Ben) out of the first two days
const heroBlocked = (s) => (s.worker === 1 || s.worker === 2) && s.starts < START + 2 * 24 * HOUR;
const dayOf = (ms) => Math.floor((ms - START) / (24 * HOUR));
const worksOn = (worker, day) => shifts.some((s) => s.worker === worker && dayOf(s.starts) === day);

const swaps = [];
let guard = 0;
while (swaps.length < 40 && guard++ < 10000) {
  const a = pick(shifts);
  if (used.has(a.id) || heroBlocked(a)) continue;
  const day = dayOf(a.starts);
  const exchange = rand() < 0.25;
  if (exchange) {
    // trade with a coworker's shift on the same day
    const b = pick(shifts.filter((s) => s.worker !== a.worker && dayOf(s.starts) === day && !used.has(s.id) && !heroBlocked(s)));
    if (!b || a.label === b.label) continue;
    used.add(a.id).add(b.id);
    swaps.push({ a: a.id, b: b.id, giver: a.worker, taker: b.worker });
  } else {
    // a coworker who is off that day covers it
    const takers = team.map((_, i) => i + 1).filter((w) => w !== a.worker && !worksOn(w, day) && !((w === 1 || w === 2) && day < 2));
    if (!takers.length) continue;
    const taker = pick(takers);
    used.add(a.id);
    swaps.push({ a: a.id, b: null, giver: a.worker, taker });
  }
}
if (swaps.length !== 40) throw new Error("could not build 40 swaps");

const allWorkers = [
  ...team.map((w, i) => `(${i + 1}, '${w.name}', true, false)`),
  ...SIM.map((w, i) => `(${13 + i}, '${w.name}', true, true)`),
];
const shiftRow = (s, sim) =>
  `(${s.id}, ${s.worker}, '${iso(s.starts)}', '${iso(s.ends)}', '${s.label}', true, ${sim}, 1, ${s.tag ? `'${s.tag}'` : "NULL"})`;
const swapRow = (s, i) =>
  `(${i + 1}, ${s.a}, ${s.b ?? "NULL"}, ${s.giver}, ${s.taker}, ${s.giver}, '${iso(START - (40 - i) * 3 * HOUR)}')`;

const sql = `-- Seeded demo: a 30-day schedule (Mon 14 Dec 2026 to Tue 12 Jan 2027), 12 people, 40 swap requests.
-- Generated by scripts/generate-seed.mjs. Do not edit by hand.
-- nox_reset_demo() is the single source of the seeded state. The seed below and the sandbox
-- "Reset sandbox" button both call it. Every seeded swap request goes through nox_check_swap,
-- the same rest check the app uses, so the seeded refusals are measured, not typed in.

CREATE FUNCTION nox_reset_demo() RETURNS jsonb
LANGUAGE plpgsql
AS $fn$
DECLARE
  r record;
  moves jsonb;
  rule numeric;
  bad integer;
  approved integer := 0;
  refused integer := 0;
  check_sql constant text := 'SELECT * FROM nox_check_swap($1::jsonb, $2)';
BEGIN
  TRUNCATE refusals, swap_requests, shifts, workers RESTART IDENTITY CASCADE;
  DELETE FROM rules;
  INSERT INTO rules (id) VALUES (1);
  SELECT min_rest_hours INTO rule FROM rules WHERE id = 1;

  INSERT INTO workers (id, name, is_seeded, is_simulation) VALUES
    ${allWorkers.join(",\n    ")};

  INSERT INTO shifts (id, worker_id, starts_at, ends_at, label, is_seeded, is_simulation, version, demo_tag) VALUES
    ${[...shifts.map((s) => shiftRow(s, false)), ...simShifts.map((s) => shiftRow(s, true))].join(",\n    ")};

  INSERT INTO swap_requests (id, shift_a_id, shift_b_id, giver_id, taker_id, requested_by, created_at) VALUES
    ${swaps.map(swapRow).join(",\n    ")};

  UPDATE swap_requests SET is_seeded = true;

  PERFORM setval(pg_get_serial_sequence('workers', 'id'), (SELECT max(id) FROM workers));
  PERFORM setval(pg_get_serial_sequence('shifts', 'id'), (SELECT max(id) FROM shifts));
  PERFORM setval(pg_get_serial_sequence('swap_requests', 'id'), (SELECT max(id) FROM swap_requests));

  -- Run every seeded request through the real rest check, in order, applying the ones that pass.
  FOR r IN SELECT * FROM swap_requests ORDER BY id LOOP
    IF r.shift_b_id IS NULL THEN
      moves := jsonb_build_array(jsonb_build_object('shift_id', r.shift_a_id, 'to_worker', r.taker_id));
    ELSE
      moves := jsonb_build_array(
        jsonb_build_object('shift_id', r.shift_a_id, 'to_worker', r.taker_id),
        jsonb_build_object('shift_id', r.shift_b_id, 'to_worker', r.giver_id));
    END IF;

    SELECT count(*) INTO bad FROM nox_check_swap(moves, rule) c WHERE c.too_short OR c.overlap;

    IF bad > 0 THEN
      INSERT INTO refusals (swap_request_id, worker_id, worker_name, prev_shift_end, next_shift_start,
                            rest_hours, rule_hours, sql_text, sql_params, source)
      SELECT r.id, c.worker_id, c.worker_name, c.prev_shift_end, c.next_shift_start,
             c.rest_hours, rule, check_sql, jsonb_build_array(moves, rule), 'seed'
      FROM nox_check_swap(moves, rule) c
      WHERE c.too_short OR c.overlap;
      UPDATE swap_requests SET status = 'refused', reason = 'rest' WHERE id = r.id;
      refused := refused + 1;
    ELSE
      UPDATE shifts s SET worker_id = (m->>'to_worker')::int, version = s.version + 1
      FROM jsonb_array_elements(moves) m
      WHERE s.id = (m->>'shift_id')::int;
      UPDATE swap_requests SET status = 'approved' WHERE id = r.id;
      approved := approved + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('approved', approved, 'refused', refused);
END;
$fn$;

SELECT nox_reset_demo();
`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/migration.sql`, sql);
console.log(`wrote ${OUT_DIR}/migration.sql: ${shifts.length} shifts, ${simShifts.length} race shifts, ${swaps.length} swaps`);
console.log("seeded gaps under 12h:\n  " + gapsReport.join("\n  "));
