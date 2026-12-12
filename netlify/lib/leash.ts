import { describe, runCheck, TIME_ZONE, WINDOW_END, WINDOW_START, type CheckResult, type GapRow } from "./check.js";
import type { Queryable } from "./db.js";
import type { ApplyMove } from "./chain.js";
import type { ChatMessage } from "./ai.js";

/**
 * The Leash: an AI agent proposes swaps, Postgres decides.
 * The agent only ever returns JSON. Nothing it says is written anywhere: every step goes through
 * runCheck (nox_check_swap) live, a veto goes back to the agent with the exact times and rest hours,
 * and only a plan that passes every check is offered to a person to apply.
 */

export const MAX_ROUNDS = 3;
export const MAX_PLAN_STEPS = 6;
export const MAX_PROMPT_CHARS = 400;
/** Live prompts per IP per hour. Each one is up to MAX_ROUNDS AI Gateway calls. */
export const LEASH_PER_IP_PER_HOUR = 5;
export const SIGNATURE = "AI is for the words. Postgres is for the truth.";

export interface RawStep {
  shiftId: number | null;
  takerId: number | null;
  reason: string;
  /** Set when the proposal itself is unusable (no such shift, unknown coworker). Counts as a veto. */
  problem?: string;
}

export interface StepVerdict {
  index: number;
  shift: { id: number; label: string; starts_at: string; ends_at: string } | null;
  giver: { id: number; name: string } | null;
  taker: { id: number; name: string } | null;
  reason: string;
  allowed: boolean;
  message: string;
  /** Every rest gap Postgres refused for this step, worst first. */
  vetoes: string[];
  worst: GapRow | null;
}

export interface LeashRound {
  round: number;
  source: "stored" | "live";
  note: string;
  steps: StepVerdict[];
  allowed: boolean;
  /** What Postgres said back to the agent after this round. Null when the plan passed. */
  feedback: string | null;
  check: CheckResult | null;
}

export interface LeashResult {
  mode: "stored" | "live";
  scenario: { id: string; title: string; prompt: string } | null;
  prompt: string;
  rule: number;
  rounds: LeashRound[];
  verified: boolean;
  moves: ApplyMove[] | null;
  ai_calls: number;
  ms: number;
  message: string;
}

export type Proposer = (round: number, history: ChatMessage[]) => Promise<{ steps: RawStep[]; note: string; raw?: string } | null>;

const iso = (v: unknown) => new Date(v as string).toISOString();

/**
 * Check a plan live, in one runCheck over every move at once, then pin each refused rest gap on the step
 * that causes it (the latest step whose shift sits on either side of the gap). A rotation only works as a
 * whole, so steps are judged together; two moves that are fine alone but clash together are caught on the
 * second one.
 */
export async function checkPlan(db: Queryable, raw: RawStep[], rule: number): Promise<{ steps: StepVerdict[]; allowed: boolean; check: CheckResult | null; moves: ApplyMove[] }> {
  const shiftIds = raw.map((s) => s.shiftId).filter((x): x is number => Number.isInteger(x));
  const takerIds = raw.map((s) => s.takerId).filter((x): x is number => Number.isInteger(x));
  const shifts = await db.query<any>(
    `SELECT s.id, s.label, s.starts_at, s.ends_at, s.worker_id, w.name FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE s.id = ANY($1::int[])`,
    [shiftIds],
  );
  const workers = await db.query<any>("SELECT id, name FROM workers WHERE id = ANY($1::int[])", [takerIds]);
  const shiftOf = new Map<number, any>(shifts.rows.map((r) => [r.id, r]));
  const nameOf = new Map<number, string>(workers.rows.map((r) => [r.id, r.name]));

  const steps: StepVerdict[] = [];
  const moves: ApplyMove[] = [];
  const stepOfShift = new Map<number, number>();
  const seen = new Set<number>();

  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const s = r.shiftId !== null ? shiftOf.get(r.shiftId) : undefined;
    const takerName = r.takerId !== null ? nameOf.get(r.takerId) : undefined;
    const base: StepVerdict = {
      index: i + 1,
      shift: s ? { id: s.id, label: s.label, starts_at: iso(s.starts_at), ends_at: iso(s.ends_at) } : null,
      giver: s ? { id: s.worker_id, name: s.name } : null,
      taker: takerName && r.takerId !== null ? { id: r.takerId, name: takerName } : null,
      reason: r.reason,
      allowed: false,
      message: "",
      vetoes: [],
      worst: null,
    };
    let problem = r.problem;
    if (!problem && !s) problem = r.shiftId === null ? "The step did not name a shift." : `There is no shift ${r.shiftId} on the schedule.`;
    if (!problem && !takerName) problem = r.takerId === null ? "The step did not name a coworker." : `There is no coworker ${r.takerId} on the team.`;
    if (!problem && s.worker_id === r.takerId) problem = `${takerName} already works that shift.`;
    if (!problem && seen.has(s.id)) problem = "This plan moves the same shift twice.";
    if (problem) {
      steps.push({ ...base, message: `No. ${problem}`, vetoes: [`No. ${problem}`] });
      continue;
    }
    seen.add(s.id);
    stepOfShift.set(s.id, i);
    moves.push({ shift_id: s.id, to_worker: r.takerId as number, from_worker: s.worker_id });
    steps.push(base);
  }

  let check: CheckResult | null = null;
  if (moves.length) {
    check = await runCheck(
      db,
      moves.map((m) => ({ shift_id: m.shift_id, to_worker: m.to_worker })),
      rule,
    );
    // Rows come back shortest rest first.
    const blame = new Map<number, GapRow[]>();
    const touching = new Map<number, GapRow[]>();
    for (const g of check.rows) {
      const owners = [g.prev_shift_id, g.next_shift_id].map((id) => stepOfShift.get(id)).filter((x): x is number => x !== undefined);
      // a gap that spans a shift someone handed over touches the giver's step
      if (!owners.length) {
        const giverStep = moves.findIndex((m) => m.from_worker === g.worker_id);
        if (giverStep >= 0) owners.push(stepOfShift.get(moves[giverStep].shift_id) as number);
      }
      for (const o of owners) touching.set(o, [...(touching.get(o) ?? []), g]);
      if ((g.too_short || g.overlap) && owners.length) {
        const latest = Math.max(...owners);
        blame.set(latest, [...(blame.get(latest) ?? []), g]);
      }
    }
    for (const [i, step] of steps.entries()) {
      if (!step.shift || step.vetoes.length) continue;
      const bad = blame.get(i) ?? [];
      if (bad.length) {
        steps[i] = { ...step, allowed: false, worst: bad[0], message: describe(false, bad[0], rule), vetoes: bad.map((g) => describe(false, g, rule)) };
      } else {
        const worst = (touching.get(i) ?? [])[0] ?? null;
        steps[i] = { ...step, allowed: true, worst, message: describe(true, worst, rule) };
      }
    }
  }
  const allowed = raw.length > 0 && steps.every((s) => s.allowed) && (check?.allowed ?? false);
  return { steps, allowed, check, moves };
}

/** The words that go back to the agent after a veto: exact times and rest hours, straight from Postgres. */
export function vetoFeedback(steps: StepVerdict[], rule: number): string {
  const lines = steps.filter((s) => !s.allowed).flatMap((s) => (s.vetoes.length ? s.vetoes : [s.message]).map((v) => `Step ${s.index} vetoed by Postgres: ${v}`));
  if (!lines.length) lines.push("Postgres vetoed the plan as a whole.");
  return `${lines.join("\n")}\nEvery worker needs at least ${rule} hours of rest and no overlapping shifts. Propose a corrected full plan as JSON.`;
}

/** Ask, check, feed the veto back, ask again. At most maxRounds. The agent never writes. */
export async function runLeash(
  db: Queryable,
  opts: { proposer: Proposer; rule: number; maxRounds?: number; mode: "stored" | "live"; prompt: string; scenario?: LeashResult["scenario"]; history?: ChatMessage[] },
): Promise<LeashResult> {
  const t0 = performance.now();
  const max = Math.min(MAX_ROUNDS, opts.maxRounds ?? MAX_ROUNDS);
  const history: ChatMessage[] = [...(opts.history ?? [])];
  const rounds: LeashRound[] = [];
  let moves: ApplyMove[] | null = null;
  let stopNote = "";
  for (let round = 1; round <= max; round++) {
    let proposal: Awaited<ReturnType<Proposer>>;
    try {
      proposal = await opts.proposer(round, history);
    } catch (err) {
      if (err instanceof LeashStop) {
        stopNote = err.message;
        break;
      }
      throw err;
    }
    if (!proposal) break;
    const verdict = await checkPlan(db, proposal.steps, opts.rule);
    const feedback = verdict.allowed ? null : vetoFeedback(verdict.steps, opts.rule);
    rounds.push({ round, source: opts.mode, note: proposal.note, steps: verdict.steps, allowed: verdict.allowed, feedback, check: verdict.check });
    if (proposal.raw !== undefined) history.push({ role: "assistant", content: proposal.raw });
    if (verdict.allowed) {
      moves = verdict.moves;
      break;
    }
    history.push({ role: "user", content: feedback as string });
  }
  const verified = moves !== null;
  const lastRound = rounds[rounds.length - 1];
  let message: string;
  if (verified) {
    message = `Round ${lastRound.round}: every step passed the rest check in Postgres. A person can apply it now.`;
  } else if (stopNote) {
    message = stopNote;
  } else if (!rounds.length) {
    message = "The agent did not propose a plan.";
  } else {
    message = `Still vetoed after ${rounds.length} ${rounds.length === 1 ? "round" : "rounds"}. Nothing was written. Postgres keeps the schedule as it is.`;
  }
  return {
    mode: opts.mode,
    scenario: opts.scenario ?? null,
    prompt: opts.prompt,
    rule: opts.rule,
    rounds,
    verified,
    moves,
    ai_calls: opts.mode === "live" ? rounds.length : 0,
    ms: Math.round(performance.now() - t0),
    message,
  };
}

/** Thrown by a proposer to end the loop politely (daily AI cap reached, gateway gone quiet). */
export class LeashStop extends Error {}

/* ---------------- Stored scenarios: 0 AI credits ---------------- */

export interface StoredScenario {
  id: string;
  title: string;
  prompt: string;
}

export async function listScenarios(db: Queryable): Promise<StoredScenario[]> {
  try {
    const { rows } = await db.query<any>("SELECT id, title, prompt FROM leash_scenarios ORDER BY position");
    return rows;
  } catch {
    return [];
  }
}

/** Load a stored plan and count the run. Shift references are by owner and start time, so they survive id changes. */
export async function storedProposer(db: Queryable, id: string): Promise<{ scenario: StoredScenario; proposer: Proposer } | null> {
  const { rows } = await db.query<any>("UPDATE leash_scenarios SET runs = runs + 1 WHERE id = $1 RETURNING id, title, prompt, rounds", [id]);
  const row = rows[0];
  if (!row) return null;
  const rounds: any[][] = row.rounds;
  const proposer: Proposer = async (round) => {
    const plan = rounds[round - 1];
    if (!plan) return null;
    const steps: RawStep[] = [];
    for (const p of plan) {
      const s = await db.query<any>(
        `SELECT s.id FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE w.name = $1 AND s.starts_at = $2 LIMIT 1`,
        [p.shift.worker, p.shift.starts_at],
      );
      const t = await db.query<any>("SELECT id FROM workers WHERE name = $1 ORDER BY is_simulation LIMIT 1", [p.taker]);
      const shiftId = s.rows[0]?.id ?? null;
      steps.push({
        shiftId,
        takerId: t.rows[0]?.id ?? null,
        reason: String(p.reason ?? ""),
        problem: shiftId === null ? `${p.shift.worker} no longer works that shift. Reset the sandbox to run this scenario again.` : undefined,
      });
    }
    return { steps, note: `Stored plan, round ${round}. 0 AI credits.` };
  };
  return { scenario: { id: row.id, title: row.title, prompt: row.prompt }, proposer };
}

/* ---------------- Live: Netlify AI Gateway ---------------- */

const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

/** The schedule as compact lines for the agent: the 12-person team plus the chain demo team. */
export async function scheduleForAgent(db: Queryable): Promise<{ team: string; schedule: string }> {
  const workers = await db.query<any>(
    `SELECT w.id, w.name FROM workers w
     WHERE NOT w.is_simulation OR EXISTS (SELECT 1 FROM shifts s WHERE s.worker_id = w.id AND s.demo_tag LIKE 'chain-%')
     ORDER BY w.id`,
  );
  const ids = workers.rows.map((r) => r.id);
  const shifts = await db.query<any>(
    `SELECT s.id, w.name, s.label, s.starts_at, s.ends_at FROM shifts s JOIN workers w ON w.id = s.worker_id
     WHERE s.worker_id = ANY($1::int[]) AND s.starts_at >= $2::timestamptz - interval '1 day' AND s.starts_at < $3
     ORDER BY s.starts_at, w.name`,
    [ids, WINDOW_START, WINDOW_END],
  );
  return {
    team: workers.rows.map((r) => `${r.id} ${r.name}`).join(", "),
    schedule: shifts.rows
      .map((r) => `${r.id} | ${r.name} | ${r.label} | ${dayFmt.format(new Date(r.starts_at))} ${timeFmt.format(new Date(r.starts_at))}-${timeFmt.format(new Date(r.ends_at))}`)
      .join("\n"),
  };
}

export function agentSystemPrompt(rule: number, team: string, schedule: string): string {
  return `You plan shift swaps for a team schedule. You never write to the schedule: Postgres checks every step you propose against the rest rule, and a person decides whether to apply your plan.
Rule: every worker needs at least ${rule} hours of rest between shifts, and nobody works two shifts at once.
Reply with one JSON object and nothing else:
{"plan": [{"shiftId": 123, "takerId": 4, "reason": "one short sentence"}], "note": "one short sentence"}
- shiftId must be an id from the schedule below. takerId must be a worker id from the team list.
- Each step moves one shift to a different worker. Use as few steps as you can, at most ${MAX_PLAN_STEPS}.
- A rotation is allowed: A's shift to B, B's shift to C, C's shift to A.
- If Postgres vetoes a step, read the times and rest hours it gives you and propose a corrected full plan.
Team (id name): ${team}
Schedule (shift id | worker | label | day start-end, Europe/London):
${schedule}`;
}

/** Never trust the agent: anything off-shape becomes a vetoed step or an empty plan. */
export function parsePlan(text: string): { steps: RawStep[]; note: string } {
  let data: any;
  try {
    data = JSON.parse(text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, ""));
  } catch {
    return { steps: [], note: "The agent's answer was not valid JSON." };
  }
  const plan = Array.isArray(data?.plan) ? data.plan : [];
  const steps: RawStep[] = plan.slice(0, MAX_PLAN_STEPS).map((p: any) => {
    const shiftId = Number(p?.shiftId);
    const takerId = Number(p?.takerId);
    return {
      shiftId: Number.isInteger(shiftId) ? shiftId : null,
      takerId: Number.isInteger(takerId) ? takerId : null,
      reason: typeof p?.reason === "string" ? p.reason.slice(0, 200) : "",
      problem: !Number.isInteger(shiftId) || !Number.isInteger(takerId) ? "The step did not name a shift id and a worker id." : undefined,
    };
  });
  const note = typeof data?.note === "string" ? data.note.slice(0, 240) : "";
  return { steps, note: plan.length > MAX_PLAN_STEPS ? `${note} (Only the first ${MAX_PLAN_STEPS} steps were checked.)`.trim() : note };
}

export function cleanPrompt(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  if (s.length < 8 || s.length > MAX_PROMPT_CHARS) return null;
  return s;
}
