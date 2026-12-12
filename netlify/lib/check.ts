import type { Queryable } from "./db.js";

export const TIME_ZONE = "Europe/London";
export const WINDOW_START = "2026-12-14T00:00:00Z";
export const WINDOW_END = "2027-01-13T00:00:00Z";

export interface Move {
  shift_id: number;
  to_worker: number;
}

export interface GapRow {
  worker_id: number;
  worker_name: string;
  prev_shift_id: number;
  next_shift_id: number;
  prev_shift_end: string;
  next_shift_start: string;
  rest_hours: number;
  rule_hours_used: number;
  too_short: boolean;
  overlap: boolean;
  prev_label?: string;
  next_label?: string;
}

export interface CheckResult {
  allowed: boolean;
  rule: number;
  rows: GapRow[];
  worst: GapRow | null;
  message: string;
  sql: { text: string; params: unknown[] };
}

/** The exact statement every check runs. The function body lives in the create_schema migration. */
export const CHECK_SQL = `SELECT c.*, p.label AS prev_label, n.label AS next_label
FROM nox_check_swap($1::jsonb, $2::numeric) c
JOIN shifts p ON p.id = c.prev_shift_id
JOIN shifts n ON n.id = c.next_shift_id`;

export function movesFor(shiftAId: number, giverId: number, takerId: number, shiftBId?: number | null): Move[] {
  const moves: Move[] = [{ shift_id: shiftAId, to_worker: takerId }];
  if (shiftBId) moves.push({ shift_id: shiftBId, to_worker: giverId });
  return moves;
}

function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v);
}

export function normaliseRow(r: any): GapRow {
  return {
    ...r,
    rest_hours: num(r.rest_hours),
    rule_hours_used: num(r.rule_hours_used),
    prev_shift_end: new Date(r.prev_shift_end).toISOString(),
    next_shift_start: new Date(r.next_shift_start).toISOString(),
  };
}

export async function runCheck(db: Queryable, moves: Move[], rule: number): Promise<CheckResult> {
  const params = [JSON.stringify(moves), rule];
  const { rows } = await db.query(CHECK_SQL, params);
  const gapRows = rows.map(normaliseRow).sort((a, b) => a.rest_hours - b.rest_hours);
  const bad = gapRows.filter((r) => r.too_short || r.overlap);
  const worst = bad[0] ?? gapRows[0] ?? null;
  const allowed = bad.length === 0;
  return {
    allowed,
    rule,
    rows: gapRows,
    worst,
    message: describe(allowed, worst, rule),
    sql: { text: CHECK_SQL, params: [moves, rule] },
  };
}

export function clock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function hoursText(h: number): string {
  const rounded = Math.round(h * 100) / 100;
  const s = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  return `${s} ${rounded === 1 ? "hour" : "hours"}'`;
}

export function ruleText(rule: number): string {
  return Number.isInteger(rule) ? String(rule) : String(rule);
}

const weekdayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short" });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE });

/** "Fri 23:00": the short weekday plus the clock time, in the schedule's time zone. */
export function clockWithDay(iso: string): string {
  return `${weekdayFmt.format(new Date(iso))} ${clock(iso)}`;
}

/** "No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11." */
export function describe(allowed: boolean, row: GapRow | null, rule: number): string {
  if (!row) {
    return allowed
      ? `Allowed. No shift sits close enough to break the ${ruleText(rule)}-hour rule.`
      : `No. The swap breaks the ${ruleText(rule)}-hour rule.`;
  }
  const finish = row.prev_label === "Close" ? "close" : "finish";
  const start = row.next_label === "Open" ? "open" : "start";
  const a = clock(row.prev_shift_end);
  const b = clock(row.next_shift_start);
  if (row.overlap) {
    const h = Math.abs(row.rest_hours);
    return `No. ${row.worker_name} would be on two shifts at once: one runs to ${a}, the next starts at ${b}, ${hoursText(h).replace("'", "")} of overlap.`;
  }
  const head = allowed ? "Allowed." : "No.";
  const who = row.worker_name;
  // Back to back: say so plainly instead of "finish at 15:00 and start at 15:00".
  if (Math.abs(row.rest_hours) < 0.005) {
    return `${head} ${who} would ${finish} at ${clockWithDay(row.prev_shift_end)} and start again right away (${hoursText(0)} rest, rule is ${ruleText(rule)}).`;
  }
  // Same clock time on different days (23:00 to 23:00 is 24 hours), or a gap of a day or more: show both weekdays.
  const sameClock = a === b && dayKeyFmt.format(new Date(row.prev_shift_end)) !== dayKeyFmt.format(new Date(row.next_shift_start));
  if (sameClock || row.rest_hours >= 24) {
    return `${head} ${who} would ${finish} at ${clockWithDay(row.prev_shift_end)} and ${start} at ${clockWithDay(row.next_shift_start)}: ${hoursText(row.rest_hours)} rest, rule is ${ruleText(rule)}.`;
  }
  return `${head} ${who} would ${finish} at ${a} and ${start} at ${b}: ${hoursText(row.rest_hours)} rest, rule is ${ruleText(rule)}.`;
}

export async function savedRule(db: Queryable): Promise<{ hours: number; source_label: string; source_url: string }> {
  const { rows } = await db.query<any>("SELECT min_rest_hours, source_label, source_url FROM rules WHERE id = 1");
  const r = rows[0] ?? { min_rest_hours: 11, source_label: "UK daily rest rule: 11 hours between shifts", source_url: "https://wagepilot.co.uk/blog/11-hour-rest-rule-uk" };
  return { hours: num(r.min_rest_hours), source_label: r.source_label, source_url: r.source_url };
}

export function parseRule(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  if (n < 0 || n > 24) return null;
  return Math.round(n * 2) / 2;
}
