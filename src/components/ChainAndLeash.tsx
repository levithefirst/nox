import { useRef, useState, type FormEvent } from "react";
import { ApiError, postJson } from "../api";
import { clock, day } from "../format";
import type { ApplyMove, ApplyOutcome, ChainResult, DeployInfo, LeashResult, LeashScenario, SqlShown, StepVerdict } from "../types";
import { Button, CheckIcon, CrossIcon, NoticeLine, type Notice } from "./ui";

const MAX_PROMPT = 400;

function restLabel(h: number | null) {
  if (h === null) return "no shift within a day";
  const r = Math.round(h * 100) / 100;
  return `${r}h shortest rest`;
}

function Verdict({ allowed, label }: { allowed: boolean; label?: string }) {
  return allowed ? (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-legal px-2 py-0.5 text-xs font-semibold text-legal-ink">
      <CheckIcon className="h-3.5 w-3.5" /> {label ?? "Passed"}
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-refuse px-2 py-0.5 text-xs font-semibold text-refuse-ink">
      <CrossIcon className="h-3.5 w-3.5" /> {label ?? "Vetoed"}
    </span>
  );
}

/** The trace of one apply: BEGIN, locks, FOR UPDATE, check, UPDATE, read back, COMMIT or ROLLBACK. */
function ApplyTrace({ outcome }: { outcome: ApplyOutcome }) {
  return (
    <div className="mt-3 rounded-xl border border-line p-3" data-testid="apply-trace">
      <div className="flex flex-wrap items-center gap-2">
        <Verdict allowed={outcome.status !== "refused"} label={outcome.status === "committed" ? "Committed" : outcome.status === "verified" ? "Verified, rolled back" : "Rolled back"} />
        <span className="text-sm font-semibold">{outcome.message}</span>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {outcome.workers.map((w) => (
          <li key={w.id} className={w.ok ? "" : "font-semibold text-refuse"}>
            {w.name}: {restLabel(w.shortest_rest_hours)}
          </li>
        ))}
      </ul>
      <ol className="mt-2 space-y-1 border-l-2 border-line pl-3 font-mono text-xs break-words">
        {outcome.steps.map((s, i) => (
          <li key={i}>
            <span className="tabular text-muted">{String(s.at_ms).padStart(4, " ")} ms</span> {s.what}
          </li>
        ))}
      </ol>
    </div>
  );
}

function StepRow({ step }: { step: StepVerdict }) {
  return (
    <li className={`rounded-lg border p-3 ${step.allowed ? "border-legal" : "border-refuse"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 text-sm font-semibold">
          {step.index}.{" "}
          {step.shift && step.giver ? (
            <>
              {step.giver.name}'s {step.shift.label.toLowerCase()}, {day(step.shift.starts_at)} {clock(step.shift.starts_at)} to {clock(step.shift.ends_at)}, to {step.taker?.name ?? "?"}
            </>
          ) : (
            "A step Postgres could not match to the schedule"
          )}
        </p>
        <Verdict allowed={step.allowed} />
      </div>
      {step.reason && <p className="mt-1 text-sm text-muted">Agent: "{step.reason}"</p>}
      {step.allowed ? (
        <p className="mt-1 text-sm">Postgres: {step.message}</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm font-medium text-refuse">
          {(step.vetoes.length ? step.vetoes : [step.message]).map((v, i) => (
            <li key={i}>Postgres: {v}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

function LeashPanel(props: {
  scenarios: LeashScenario[];
  deploy: DeployInfo | null;
  onSql: (s: SqlShown) => void;
  onApplied: () => void;
  onAiCalls: (n: number) => void;
}) {
  const [result, setResult] = useState<LeashResult | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState<ApplyOutcome | null>(null);
  const [openSql, setOpenSql] = useState<number[]>([]);
  const inFlight = useRef(false);

  const toggleSql = (round: number) => setOpenSql((o) => (o.includes(round) ? o.filter((x) => x !== round) : [...o, round]));

  const run = async (key: string, body: Record<string, unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(key);
    setNotice(null);
    setApplied(null);
    setOpenSql([]);
    try {
      const res = await postJson<{ leash: LeashResult; ai_live_calls: number }>("/api/leash", body);
      setResult(res.leash);
      if (res.leash.mode === "live") props.onAiCalls(res.ai_live_calls);
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setRunning(null);
      inFlight.current = false;
    }
  };

  const ask = (e: FormEvent) => {
    e.preventDefault();
    const p = prompt.trim();
    if (p.length < 8) {
      setNotice({ tone: "error", text: "Describe the swap you need in a sentence, for example: Ben can't do Friday's close." });
      return;
    }
    run("live", { prompt: p });
  };

  const apply = async (moves: ApplyMove[]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setApplying(true);
    setNotice(null);
    try {
      const res = await postJson<{ outcome: ApplyOutcome }>("/api/chain", { action: "apply", moves });
      setApplied(res.outcome);
      if (res.outcome.status === "committed") props.onApplied();
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setApplying(false);
      inFlight.current = false;
    }
  };

  const busy = running !== null || applying;
  return (
    <div id="leash" className="min-w-0 scroll-mt-24 p-4 sm:p-6" data-testid="leash">
      <h3 className="font-display text-2xl">The Leash</h3>
      <p className="mt-1 text-[15px] text-muted">
        An AI agent proposes swaps. It cannot write a single row. Every step goes through the rest check in Postgres, a veto goes back to the agent with the exact times, and only a plan that
        passes every check reaches a person.
      </p>

      <p className="mt-4 font-mono text-[11px] tracking-wider text-muted uppercase">Stored plans: 0 AI credits, checked live</p>
      <div className="mt-2 grid gap-2">
        {props.scenarios.map((s) => (
          <Button
            key={s.id}
            className="justify-start text-left"
            onClick={() => run(s.id, { scenario: s.id })}
            busy={running === s.id}
            busyLabel="Checking each step in Postgres..."
            disabled={busy && running !== s.id}
            data-testid={"leash-" + s.id}
          >
            {s.title}
          </Button>
        ))}
      </div>

      <form className="mt-4" onSubmit={ask}>
        <label htmlFor="leash-prompt" className="font-mono text-[11px] tracking-wider text-muted uppercase">
          Or ask in your own words: live AI Gateway
        </label>
        <textarea
          id="leash-prompt"
          aria-label="Describe a schedule swap or coverage request"
          className="mt-2 block min-h-20 w-full rounded-xl border border-line-strong bg-surface p-3 text-[15px] text-ink"
          maxLength={MAX_PROMPT}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Kofi can't do his Monday close. Who can cover it?"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="submit" busy={running === "live"} busyLabel="Agent and Postgres at work..." disabled={busy && running !== "live"}>
            Ask the agent
          </Button>
          <span className="text-xs text-muted">Up to 3 rounds. 5 prompts an hour. Runs only when you press it.</span>
        </div>
      </form>
      <NoticeLine notice={notice} />

      {result && (
        <div className="mt-5" aria-live="polite" data-testid="leash-result">
          {result.scenario && <p className="text-sm text-muted">Prompt: "{result.prompt}"</p>}
          <ol className="mt-3 space-y-4">
            {result.rounds.map((r) => (
              <li key={r.round}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs tracking-wider uppercase">
                    Round {r.round}: {r.source === "stored" ? "stored plan" : "AI Gateway"}
                  </p>
                  <Verdict allowed={r.allowed} label={r.allowed ? "Plan passed" : "Plan vetoed"} />
                </div>
                {r.note && r.source === "live" && <p className="mt-1 text-sm text-muted">Agent: "{r.note}"</p>}
                <ol className="mt-2 space-y-2">
                  {r.steps.map((s) => (
                    <StepRow key={s.index} step={s} />
                  ))}
                </ol>
                {r.feedback && <p className="mt-2 text-xs text-muted">Sent back to the agent: the veto above, word for word.</p>}
                {r.check && (
                  <>
                    <Button
                      variant="quiet"
                      className="mt-1 px-0"
                      onClick={() => toggleSql(r.round)}
                      aria-expanded={openSql.includes(r.round)}
                      aria-controls={"leash-sql-" + r.round}
                    >
                      {openSql.includes(r.round) ? "Hide" : "Show"} the SQL for round {r.round}
                    </Button>
                    {openSql.includes(r.round) && (
                      <pre
                        id={"leash-sql-" + r.round}
                        className="mt-1 max-w-full overflow-x-auto rounded-xl bg-code-bg p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-code-ink"
                        data-testid={"leash-sql-" + r.round}
                      >
                        {r.check.sql.text}
                        {"\n\n-- parameters\n"}
                        {JSON.stringify(r.check.sql.params)}
                        {"\n\n-- " + result.ms + " ms for this whole run, every round included"}
                      </pre>
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
          <p className={`mt-3 text-sm font-semibold ${result.verified ? "text-legal" : "text-refuse"}`}>{result.message}</p>
          <p className="mt-1 text-xs text-muted">
            {result.ai_calls} AI Gateway {result.ai_calls === 1 ? "call" : "calls"}, {result.ms} ms in all.
          </p>
          {result.verified && result.moves && (
            <div className="mt-3">
              <Button variant="primary" onClick={() => apply(result.moves!)} busy={applying} busyLabel="One transaction..." disabled={running !== null} data-testid="apply-verified-plan">
                <CheckIcon /> Apply verified plan
              </Button>
              <p className="mt-1 text-xs text-muted">
                {props.deploy?.isProduction
                  ? "On the live site this runs the whole transaction, then rolls it back, so the demo schedule stays as it is."
                  : "One transaction, locks on every worker, re-checked before COMMIT. Reset sandbox puts it back."}
              </p>
            </div>
          )}
          {applied && <ApplyTrace outcome={applied} />}
        </div>
      )}
    </div>
  );
}

function ChainPanel(props: { deploy: DeployInfo | null; onSql: (s: SqlShown) => void; onApplied: () => void }) {
  const [chain, setChain] = useState<ChainResult | null>(null);
  const [finding, setFinding] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [outcome, setOutcome] = useState<ApplyOutcome | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const inFlight = useRef(false);
  const sandbox = !props.deploy?.isProduction;

  const guard = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      inFlight.current = false;
    }
  };

  const find = () =>
    guard(async () => {
      setFinding(true);
      setOutcome(null);
      try {
        const res = await postJson<{ chain: ChainResult }>("/api/chain", { action: "find" });
        setChain(res.chain);
        if (!res.chain.found) setNotice({ tone: "info", text: res.chain.message });
      } finally {
        setFinding(false);
      }
    });

  const apply = () =>
    guard(async () => {
      if (!chain) return;
      setApplying(true);
      try {
        const res = await postJson<{ outcome: ApplyOutcome }>("/api/chain", { action: "apply", moves: chain.moves });
        setOutcome(res.outcome);
        if (res.outcome.status === "committed") props.onApplied();
      } finally {
        setApplying(false);
      }
    });

  const restore = () =>
    guard(async () => {
      setRestoring(true);
      try {
        await postJson("/api/chain", { action: "restore" });
        setOutcome(null);
        setChain(null);
        setNotice({ tone: "success", text: "Priya, Quinn and Remy are back on their own shifts. Nothing else changed." });
      } finally {
        setRestoring(false);
      }
    });

  const busy = finding || applying || restoring;
  const loop = chain?.found ? [...chain.steps.map((s) => s.from), chain.steps[0].from] : [];
  const restOf = (id: number) => chain?.workers.find((w) => w.id === id)?.shortest_rest_hours ?? null;
  return (
    <div id="chains" className="min-w-0 scroll-mt-24 border-t border-line p-4 pb-28 sm:p-6 sm:pb-28 lg:border-t-0 lg:border-l" data-testid="chains">
      <h3 className="font-display text-2xl">Swap Chains</h3>
      <p className="mt-1 text-[15px] text-muted">
        Priya can't work her Monday close. Nobody can cover it outright, and no straight trade keeps everyone legal. One recursive query in Postgres walks every rotation of 3 or 4 people
        and checks each hop with the same rest rule. Priya, Quinn and Remy are a demo-only team, so the 12-person schedule is never touched.
      </p>
      <Button className="mt-3" variant="primary" onClick={find} busy={finding} busyLabel="Searching in SQL..." disabled={busy && !finding} data-testid="find-chain">
        Find 3-way chain in SQL
      </Button>
      <NoticeLine notice={notice} />

      {chain?.found && (
        <div className="mt-4" aria-live="polite" data-testid="chain-result">
          <ol className="flex flex-wrap items-center gap-x-1 gap-y-2" aria-label={chain.message}>
            {loop.map((w, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && (
                  <span aria-hidden="true" className="px-1 font-mono text-accent">
                    {"→"}
                  </span>
                )}
                <span className="rounded-xl border border-line-strong px-3 py-1.5">
                  <span className="block font-semibold">{w.name}</span>
                  {i < loop.length - 1 && <span className="block font-mono text-[11px] text-muted">{restLabel(restOf(w.id))}</span>}
                </span>
              </li>
            ))}
          </ol>
          <ul className="mt-3 space-y-1 text-sm">
            {chain.steps.map((s) => (
              <li key={s.shift.id}>
                {s.from.name}'s {s.shift.label.toLowerCase()}, {day(s.shift.starts_at)} {clock(s.shift.starts_at)} to {clock(s.shift.ends_at)}, goes to <strong>{s.to.name}</strong>
              </li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-xs text-muted">
            {chain.ms} ms in Postgres. {chain.direct_covers} direct {chain.direct_covers === 1 ? "cover" : "covers"}, {chain.sizes["2"] ?? 0} legal straight{" "}
            {(chain.sizes["2"] ?? 0) === 1 ? "trade" : "trades"}, {chain.sizes["3"] ?? 0} legal 3-way {(chain.sizes["3"] ?? 0) === 1 ? "rotation" : "rotations"}. Rule: {chain.rule} hours.
          </p>
          <div className="mt-3 flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
            <Button onClick={() => props.onSql({ title: "swap chain finder (WITH RECURSIVE)", text: chain.sql.text, params: chain.sql.params })}>Show the SQL</Button>
            <Button variant="primary" onClick={apply} busy={applying} busyLabel="One transaction..." disabled={busy && !applying} data-testid="apply-chain">
              Apply chain atomically
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted">
            {sandbox
              ? `BEGIN, a lock on all ${chain.moves.length} workers lowest id first, re-read FOR UPDATE, re-check everyone, ${chain.moves.length} UPDATEs, COMMIT. Or ROLLBACK if anyone breaks the rule.`
              : "On the live site this runs the whole transaction, locks and checks included, then rolls it back on purpose."}
          </p>
        </div>
      )}
      {outcome && <ApplyTrace outcome={outcome} />}
      {outcome?.status === "committed" && sandbox && (
        <Button className="mt-3" variant="danger" onClick={restore} busy={restoring}>
          Put the chain team back
        </Button>
      )}
    </div>
  );
}

/** Round 4: The Leash and Swap Chains, side by side. Nothing here runs until you press something. */
export function ChainAndLeash(props: {
  scenarios: LeashScenario[];
  deploy: DeployInfo | null;
  onSql: (s: SqlShown) => void;
  onChanged: () => void;
  onAiCalls: (n: number) => void;
}) {
  return (
    <section id="leash-and-chains" aria-labelledby="leash-and-chains-title" className="min-w-0 scroll-mt-24 rounded-[24px] border border-line bg-surface">
      <div className="border-b border-line p-4 sm:p-8">
        <p className="mb-2 font-mono text-xs tracking-wider text-muted uppercase">AI agent vs. Postgres veto</p>
        <h2 id="leash-and-chains-title" className="font-display text-[28px] leading-[1.08] text-ink sm:text-[40px]">
          AI is for the words. Postgres is for the truth.
        </h2>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 [&>*]:min-w-0">
        <LeashPanel scenarios={props.scenarios} deploy={props.deploy} onSql={props.onSql} onApplied={props.onChanged} onAiCalls={props.onAiCalls} />
        <ChainPanel deploy={props.deploy} onSql={props.onSql} onApplied={props.onChanged} />
      </div>
    </section>
  );
}
