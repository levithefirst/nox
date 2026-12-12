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

export interface SqlShown {
  title: string;
  text: string;
  params: unknown[];
  highlight?: { times?: string[]; rest?: number };
}

export interface CheckResult {
  allowed: boolean;
  rule: number;
  rows: GapRow[];
  worst: GapRow | null;
  message: string;
  sql: { text: string; params: unknown[] };
}

export interface Shift {
  id: number;
  worker_id: number;
  starts_at: string;
  ends_at: string;
  label: string;
  version: number;
  demo_tag: string | null;
  prev_end: string | null;
  rest_before: number | null;
}

export interface Worker {
  id: number;
  name: string;
  is_seeded: boolean;
}

export interface Refusal {
  id: number;
  swap_request_id: number;
  worker_name: string;
  prev_shift_end: string;
  next_shift_start: string;
  rest_hours: number;
  rule_hours: number;
  sql_text: string;
  sql_params: unknown[];
  source: "seed" | "live" | "simulation";
  created_at: string;
  message: string;
}

export interface DeployInfo {
  context: string;
  branch: string | null;
  isProduction: boolean;
  isSandbox: boolean;
  database: string;
}

export interface PlainCheck {
  allowed: boolean;
  clashes: number;
  sql: { text: string; params: unknown[] };
}

export interface PrimitiveStats {
  swaps_checked: number;
  refusals_total: number;
  ai_live_calls: number;
  ai_cache_hits: number;
  ai_cached_answers: number;
}

export interface Hero {
  shift_id: number;
  giver: { id: number; name: string };
  taker: { id: number; name: string };
  starts_at: string;
  ends_at: string;
  check: CheckResult;
  plain: PlainCheck;
  topLegal: TopLegal | null;
}

/** The next best legal swap for the hero shift, from the same SQL as the finder. */
export interface TopLegal {
  shiftId: number;
  workerId: number;
  workerName: string;
  shortestRestHours: number | null;
  rule: number;
}

export interface Board {
  deploy: DeployInfo;
  rule: { hours: number; source_label: string; source_url: string };
  hero: Hero | null;
  heatmap: { shifts: Shift[]; sql: { text: string; params: unknown[] } };
  counts: { seeded_requests: number; seeded_refused: number; live_refused: number; seeded_people: number; as_of: string };
  primitive: PrimitiveStats;
  refusals: Refusal[];
  workers: Worker[];
  function_source: string;
  leash_scenarios?: LeashScenario[];
}

export interface FinderOption {
  worker_id: number;
  name: string;
  taker_min_rest: number | null;
  giver_min_rest: number | null;
  gaps: GapRow[];
}

export interface SwapStep {
  at_ms: number;
  what: string;
  sql?: string;
  params?: unknown[];
}

export interface SwapOutcome {
  status: "approved" | "refused" | "error";
  swap_request_id: number | null;
  check: CheckResult | null;
  giver: { id: number; name: string } | null;
  taker: { id: number; name: string } | null;
  lock_wait_ms: number;
  steps: SwapStep[];
  error?: string;
  label?: string;
  shift?: { id: number; label: string; starts_at: string; ends_at: string };
}

export interface ProposedRow {
  worker: string;
  date: string;
  start: string;
  end: string;
  problem?: string;
}

/* ---------------- Swap chains ---------------- */

export interface ChainShift {
  id: number;
  label: string;
  starts_at: string;
  ends_at: string;
}

export interface WorkerRest {
  id: number;
  name: string;
  shortest_rest_hours: number | null;
  ok: boolean;
}

export interface ApplyMove {
  shift_id: number;
  to_worker: number;
  from_worker?: number;
}

export interface ChainResult {
  found: boolean;
  target: { shift: ChainShift; owner: { id: number; name: string } } | null;
  people: number;
  steps: Array<{ shift: ChainShift; from: { id: number; name: string }; to: { id: number; name: string } }>;
  workers: WorkerRest[];
  moves: ApplyMove[];
  sizes: Record<string, number>;
  direct_covers: number;
  rule: number;
  ms: number;
  message: string;
  sql: { text: string; params: unknown[] };
  check: CheckResult | null;
}

export interface ApplyOutcome {
  status: "committed" | "verified" | "refused";
  dry_run: boolean;
  check: CheckResult | null;
  workers: WorkerRest[];
  lock_ids: number[];
  lock_wait_ms: number;
  steps: SwapStep[];
  message: string;
}

/* ---------------- The Leash ---------------- */

export interface LeashScenario {
  id: string;
  title: string;
  prompt: string;
}

export interface StepVerdict {
  index: number;
  shift: ChainShift | null;
  giver: { id: number; name: string } | null;
  taker: { id: number; name: string } | null;
  reason: string;
  allowed: boolean;
  message: string;
  vetoes: string[];
  worst: GapRow | null;
}

export interface LeashRound {
  round: number;
  source: "stored" | "live";
  note: string;
  steps: StepVerdict[];
  allowed: boolean;
  feedback: string | null;
  check: CheckResult | null;
}

export interface LeashResult {
  mode: "stored" | "live";
  scenario: LeashScenario | null;
  prompt: string;
  rule: number;
  rounds: LeashRound[];
  verified: boolean;
  moves: ApplyMove[] | null;
  ai_calls: number;
  ms: number;
  message: string;
}
