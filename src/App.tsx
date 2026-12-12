import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getJson, postJson } from "./api";
import { Finder } from "./components/Finder";
import { Header } from "./components/Header";
import { Heatmap, type Cell } from "./components/Heatmap";
import { Hero } from "./components/Hero";
import { Import } from "./components/Import";
import { NetlifyAtWork } from "./components/NetlifyAtWork";
import { Claims, ProofLine } from "./components/ProofLine";
import { Race } from "./components/Race";
import { Refusals } from "./components/Refusals";
import { ShiftPanel } from "./components/ShiftPanel";
import { SqlPanel } from "./components/SqlPanel";
import { NoxLogo } from "./components/NoxLogo";
import { Button, NoticeLine, Section, type Notice } from "./components/ui";
import { ChainAndLeash } from "./components/ChainAndLeash";
import { clock, day } from "./format";
import { useSettle } from "./useSettle";
import type { Board, CheckResult, PlainCheck, SqlShown, SwapOutcome, TopLegal } from "./types";

function sqlFromCheck(title: string, c: CheckResult): SqlShown {
  return {
    title,
    text: c.sql.text,
    params: c.sql.params,
    highlight: c.worst ? { times: [c.worst.prev_shift_end, c.worst.next_shift_start].map((t) => `${day(t)} ${clock(t)}`), rest: c.worst.rest_hours } : undefined,
  };
}

export default function App() {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rule, setRule] = useState(11);
  const [heroCheck, setHeroCheck] = useState<CheckResult | null>(null);
  const [heroPlain, setHeroPlain] = useState<PlainCheck | null>(null);
  const [topLegal, setTopLegal] = useState<TopLegal | null>(null);
  const [tryingTop, setTryingTop] = useState(false);
  const [swappedTo, setSwappedTo] = useState<string | null>(null);
  const [settling, settleBriefly] = useSettle(700);
  const [checking, setChecking] = useState(false);
  const [sql, setSql] = useState<SqlShown | null>(null);
  const [selected, setSelected] = useState<{ workerId: number; dayIso: string } | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [heroNotice, setHeroNotice] = useState<Notice>(null);
  const [trying, setTrying] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [sandboxNotice, setSandboxNotice] = useState<Notice>(null);
  const checkSeq = useRef(0);
  const ruleRef = useRef(11);
  // Synchronous guard shared by both swap buttons: state updates are async, a ref is not, so a fast
  // double-click cannot slip a second request in before the first render disables the button.
  const swapInFlight = useRef(false);

  const recheckHero = useCallback(async (b: Board, value: number) => {
    if (!b.hero) return;
    const seq = ++checkSeq.current;
    setChecking(true);
    try {
      // One read-only request: the rest check, the plain check and the next best legal swap at this rule.
      const res = await postJson<{ check: CheckResult; plain: PlainCheck; topLegal: TopLegal | null }>("/api/check", {
        shiftId: b.hero.shift_id,
        takerId: b.hero.taker.id,
        rule: value,
        topLegal: true,
      });
      if (seq !== checkSeq.current) return; // a newer value is on its way
      setHeroCheck(res.check);
      setHeroPlain(res.plain);
      setTopLegal(res.topLegal ?? null);
      setSql(sqlFromCheck(`rest check at ${value} hours`, res.check));
    } catch (e) {
      if (seq === checkSeq.current) setHeroNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      if (seq === checkSeq.current) setChecking(false);
    }
  }, []);

  /** Load the board. Runs on page load, and again only after you change something. */
  const load = useCallback(
    async (first = false) => {
      try {
        const b = await getJson<Board>("/api/board");
        setBoard(b);
        setLoadError(null);
        setHeroPlain(b.hero?.plain ?? null);
        if (first) {
          setRule(b.rule.hours);
          ruleRef.current = b.rule.hours;
          setHeroCheck(b.hero?.check ?? null);
          setTopLegal(b.hero?.topLegal ?? null);
          if (b.hero) setSql(sqlFromCheck("the refusal on screen", b.hero.check));
        } else if (b.hero && ruleRef.current !== b.hero.check.rule) {
          await recheckHero(b, ruleRef.current);
        } else {
          setHeroCheck(b.hero?.check ?? null);
          setTopLegal(b.hero?.topLegal ?? null);
        }
      } catch (e) {
        setLoadError((e as ApiError).message);
      }
    },
    [recheckHero],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice in dev; load once
    started.current = true;
    load(true);
  }, [load]);

  const onRuleInput = (v: number) => {
    setSwappedTo(null);
    setRule(v);
    ruleRef.current = v;
  };
  const onRuleCommit = (v: number) => {
    if (board) recheckHero(board, v);
  };

  const trySwap = async () => {
    if (swapInFlight.current || !board?.hero) return;
    swapInFlight.current = true;
    setTrying(true);
    setHeroNotice(null);
    try {
      const res = await postJson<{ outcome: SwapOutcome }>("/api/swap", { shiftId: board.hero.shift_id, takerId: board.hero.taker.id });
      const o = res.outcome;
      if (o.check) setSql(sqlFromCheck(`swap ${o.status}`, o.check));
      setHeroNotice(
        o.status === "refused"
          ? { tone: "info", text: `Refused for real, in one transaction, and counted as a live refusal. ${o.check?.message ?? ""}` }
          : { tone: "success", text: `The saved rule allowed it, so ${o.taker?.name} now works that shift.` },
      );
      await load();
    } catch (e) {
      setHeroNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setTrying(false);
      swapInFlight.current = false;
      settleBriefly();
    }
  };

  /** The rule presets on the dial: same read-only re-check as the slider. Nothing is saved. */
  const onPreset = (v: number) => {
    onRuleInput(v);
    onRuleCommit(v);
  };

  /** "No, but this one works". On the live site this is a read-only check; on a sandbox branch it is a real swap. */
  const tryTopLegal = async () => {
    if (swapInFlight.current || !board?.hero || !topLegal) return;
    swapInFlight.current = true;
    setTryingTop(true);
    setHeroNotice(null);
    try {
      if (board.deploy.isProduction) {
        const res = await postJson<{ check: CheckResult }>("/api/check", { shiftId: topLegal.shiftId, takerId: topLegal.workerId, rule: ruleRef.current });
        setSql(sqlFromCheck("legal swap with " + topLegal.workerName, res.check));
        setHeroNotice({
          tone: res.check.allowed ? "success" : "info",
          text: "Checked in SQL, nothing saved on the live site. " + res.check.message + " To make it for real, use Try to break it.",
        });
      } else {
        const res = await postJson<{ outcome: SwapOutcome }>("/api/swap", { shiftId: topLegal.shiftId, takerId: topLegal.workerId });
        const o = res.outcome;
        if (o.check) setSql(sqlFromCheck("swap with " + topLegal.workerName + " " + o.status, o.check));
        setHeroNotice(
          o.status === "approved"
            ? { tone: "success", text: "Swapped for real in one transaction: " + topLegal.workerName + " now works that shift. " + (o.check?.message ?? "") + " Reset sandbox puts it back." }
            : { tone: "info", text: "Refused for real, in one transaction. " + (o.check?.message ?? "") },
        );
        setHighlight(topLegal.shiftId);
        if (o.status === "approved") setSwappedTo(topLegal.workerName.split(" ")[0]);
        await load();
      }
    } catch (e) {
      setHeroNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setTryingTop(false);
      swapInFlight.current = false;
      settleBriefly();
    }
  };

  const saveRule = async () => {
    setSavingRule(true);
    try {
      await postJson("/api/rule", { hours: rule });
      await load();
    } catch (e) {
      setHeroNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setSavingRule(false);
    }
  };

  const reset = async () => {
    setResetting(true);
    setSandboxNotice(null);
    try {
      await postJson("/api/reset");
      setSelected(null);
      setHighlight(null);
      setSwappedTo(null);
      setSandboxNotice({ tone: "success", text: "The seeded schedule, swaps and refusals are back, in this database branch only." });
      const b = await getJson<Board>("/api/board");
      setBoard(b);
      setHeroPlain(b.hero?.plain ?? null);
      setRule(b.rule.hours);
      ruleRef.current = b.rule.hours;
      setHeroCheck(b.hero?.check ?? null);
      setTopLegal(b.hero?.topLegal ?? null);
    } catch (e) {
      setSandboxNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setResetting(false);
    }
  };

  const onChanged = (shiftId?: number) => {
    setHighlight(shiftId ?? null);
    load();
  };

  const selectedCell: Cell | null = (() => {
    if (!board || !selected) return null;
    const worker = board.workers.find((w) => w.id === selected.workerId);
    if (!worker) return null;
    const shifts = board.heatmap.shifts.filter((s) => s.worker_id === worker.id && day(s.starts_at) === day(selected.dayIso));
    return { worker, dayIso: selected.dayIso, shifts, rest: null, status: shifts.length ? "legal" : "off" };
  })();

  const deploy = board?.deploy ?? null;
  const hero = board?.hero ?? null;

  return (
    <div id="top" className="min-h-screen">
      <a href="#main" className="sr-only-focusable fixed top-2 left-2 z-50 rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink">
        Skip to content
      </a>
      <Header deploy={deploy} />
      <main id="main" className="mx-auto grid max-w-[1200px] grid-cols-1 gap-6 px-4 pt-3 pb-10 sm:px-6 sm:gap-8 [&>*]:min-w-0">
        {/* Phones have no header nav, so one thin line at the top reaches the two headline features in one tap. */}
        <p className="text-sm text-muted lg:hidden" data-testid="quick-jump">
          Jump to:{" "}
          <a href="#leash" className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4">
            The Leash
          </a>
          {" or "}
          <a href="#chains" className="inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4">
            Swap chains
          </a>
        </p>
        {loadError && !board && (
          <div role="alert" className="mt-6 rounded-[20px] border-2 border-refuse bg-refuse-soft p-4">
            <p className="font-bold">The schedule did not load.</p>
            <p className="mt-1">{loadError}</p>
            <Button className="mt-3" onClick={() => load(true)}>
              Try again
            </Button>
          </div>
        )}
        {!board && !loadError && (
          // Same rough size as the loaded first screen, so nothing below jumps when /api/board answers.
          <div className="grid min-h-[2200px] content-start gap-5 pt-4 sm:pt-10" aria-busy="true" aria-label="Loading the schedule">
            <div className="h-9 w-3/4 max-w-xl rounded-full bg-surface-2" />
            <div className="h-[260px] rounded-[24px] bg-surface-2 sm:h-[200px]" />
            <div className="h-24 max-w-2xl rounded-2xl bg-surface-2" />
            <div className="h-[1100px] rounded-[28px] bg-surface-2 lg:h-[760px]" />
          </div>
        )}

        {board && (
          <>
            <Hero
              hero={hero}
              check={heroCheck}
              plain={heroPlain}
              onShowPlainSql={() => {
                if (heroPlain) setSql({ title: "plain swap app: overlap only", text: heroPlain.sql.text, params: heroPlain.sql.params });
                document.getElementById("sql")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              shifts={board.heatmap.shifts}
              rule={rule}
              savedRule={board.rule.hours}
              ruleSource={{ label: board.rule.source_label, url: board.rule.source_url }}
              deploy={deploy}
              checking={checking}
              onRuleInput={onRuleInput}
              onRuleCommit={onRuleCommit}
              onTrySwap={trySwap}
              trying={trying}
              notice={heroNotice}
              onShowSql={() => {
                if (heroCheck) setSql(sqlFromCheck("the refusal on screen", heroCheck));
                document.getElementById("sql")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onSaveRule={saveRule}
              savingRule={savingRule}
              topLegal={topLegal}
              onTryTopLegal={tryTopLegal}
              tryingTop={tryingTop}
              swappedTo={swappedTo}
              settling={settling}
              onPreset={onPreset}
            />

            <NetlifyAtWork board={board} />

            <ProofLine counts={board.counts} />

            <ChainAndLeash
              scenarios={board.leash_scenarios ?? []}
              deploy={deploy}
              onSql={(s) => {
                setSql(s);
                document.getElementById("sql")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              onChanged={() => load()}
              onAiCalls={(n) => setBoard((b) => (b ? { ...b, primitive: { ...b.primitive, ai_live_calls: n } } : b))}
            />

            {hero && (
              <Section
                index="01"
                id="finder"
                kicker={`You're ${hero.giver.name}`}
                title="Find me a legal swap tonight"
                intro={
                  <p>
                    You can't do {day(hero.starts_at)}'s close, {clock(hero.starts_at)} to {clock(hero.ends_at)}. One SQL query checks every coworker and returns only the ones who keep both of
                    you at {rule} hours' rest or more.
                  </p>
                }
              >
                <Finder
                  shiftId={hero.shift_id}
                  giverName={hero.giver.name}
                  shiftStart={hero.starts_at}
                  shiftEnd={hero.ends_at}
                  rule={rule}
                  savedRule={board.rule.hours}
                  title="Find me a legal swap tonight"
                  onSql={setSql}
                  onSwapped={(o) => onChanged(o.status === "approved" ? hero.shift_id : undefined)}
                />
              </Section>
            )}

            <SqlPanel sql={sql} functionSource={board.function_source} />

            <Section
              index="02"
              id="heatmap"
              kicker="One SQL query, on page load"
              title="Rest across the whole schedule"
              intro={<p>30 days, everyone on the team. Each cell is the rest before that day's shift, coloured by the rule above. Tap a cell to see the shift, find a cover or try any swap.</p>}
            >
              <Heatmap
                shifts={board.heatmap.shifts}
                workers={board.workers}
                rule={rule}
                selected={selected}
                highlightShiftId={highlight}
                onSelect={(c) => {
                  setSelected({ workerId: c.worker.id, dayIso: c.dayIso });
                  setSql({ title: "heatmap (one query)", text: board.heatmap.sql.text, params: board.heatmap.sql.params });
                }}
              />
              <div className="mt-4" aria-live="polite">
                {selectedCell && (
                  <ShiftPanel
                    cell={selectedCell}
                    shifts={board.heatmap.shifts}
                    workers={board.workers}
                    rule={rule}
                    savedRule={board.rule.hours}
                    deploy={deploy}
                    onSql={setSql}
                    onChanged={onChanged}
                    onClose={() => setSelected(null)}
                  />
                )}
              </div>
            </Section>

            <Section index="03" id="race" kicker="Two swaps, the same second" title="Simulate Race Condition">
              <Race onSql={setSql} onDone={() => load()} />
            </Section>

            <Section
              index="04"
              id="import"
              kicker="Netlify AI Gateway"
              title="Photo of a paper schedule in, rows out"
              intro={<p>Snap the schedule on the staff room wall. Nox proposes rows, you fix them, and nothing is saved until you press Confirm these shifts. Then the same rest check runs.</p>}
            >
              <Import deploy={deploy} onSql={setSql} onSaved={() => load()} />
            </Section>

            <Section
              index="05"
              id="refusals"
              kicker="Every refusal, with its SQL"
              title="Refusals"
              intro={<p>Each one keeps the query and parameters that refused it, and both shift times, so you can re-check it by subtracting.</p>}
            >
              <Refusals refusals={board.refusals} onSql={setSql} />
            </Section>

            {!deploy?.isProduction && (
              <Section
                id="sandbox"
                kicker={deploy?.isSandbox ? "Sandbox" : "Local"}
                title="Reset sandbox"
                intro={
                  <p>
                    {deploy?.isSandbox ? "You're in a separate database branch. The live site is not affected. " : "You're on a local database. "}
                    Reset puts back the seeded schedule, the 40 seeded swaps and their refusals, and the 11-hour rule. Your live refusals here are cleared too.
                  </p>
                }
              >
                <Button variant="danger" onClick={reset} busy={resetting}>
                  Reset sandbox
                </Button>
                <p className="mt-2 text-sm text-muted">Database: {deploy?.database}</p>
                <NoticeLine notice={sandboxNotice} />
              </Section>
            )}

            <Claims />
          </>
        )}
      </main>
      <footer className="border-t border-line">
        {/* Bottom clearance so the free-plan "Powered by Netlify" badge (bottom right, about 190 x 44 px) never covers text. */}
        <div className="mx-auto grid max-w-[1200px] gap-3 px-4 pt-10 pb-24 text-sm text-muted sm:px-6">
          <p className="font-display flex items-center gap-3 text-[clamp(56px,12vw,160px)] leading-[0.9] text-ink" aria-hidden="true">
            <NoxLogo className="h-[0.8em] w-[0.8em] shrink-0 text-accent" />
            Nox
          </p>
          <p className="font-display text-2xl text-ink sm:text-3xl">Close at 23:00, open at 07:00? Not on this schedule.</p>
          <p>
            Built by levithefirst for Netlify Unwrapped, Week 2: Work tools. Netlify Database runs the rest check and every swap. Netlify AI Gateway reads schedule photos.
          </p>
          <p>Nox is named after the Roman goddess of night, for the rest between a closing shift and the next morning's open.</p>
        </div>
      </footer>
    </div>
  );
}
