import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CheckResult, DeployInfo, Hero as HeroData, PlainCheck, Shift, TopLegal } from "../types";
import { clock, day, dayKey, hours } from "../format";
import { NoxLogo } from "./NoxLogo";
import { RestDial } from "./RestDial";
import { Button, CheckIcon, CrossIcon, NoticeLine, StatusPill, type Notice } from "./ui";

/** The long-lived "Try to break it" deploy preview. NOX_BREAK_URL at build time wins; this keeps local dev and other previews working. */
export const DEFAULT_BREAK_URL = "https://deploy-preview-1--nox-guard.netlify.app";
const BREAK_URL = __NOX_BREAK_URL__ || DEFAULT_BREAK_URL;
const SITE_URL = "https://nox-guard.netlify.app";

function onBreakSite(): boolean {
  try {
    return typeof location !== "undefined" && location.origin === new URL(BREAK_URL).origin;
  } catch {
    return false;
  }
}

/** The text "Copy refusal" puts on the clipboard: the answer, the math and the link. */
export function shareText(check: CheckResult): string {
  const w = check.worst;
  const body = check.message.replace(/^(No|Allowed)\.\s*/, "");
  const math = w && !w.overlap ? " " + clock(w.next_shift_start) + " minus " + clock(w.prev_shift_end) + " the night before is " + hours(w.rest_hours) + " of rest." : "";
  return "Nox " + (check.allowed ? "allowed" : "refused") + " this swap. " + body + math + " Check it yourself: " + SITE_URL;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

const hourOf = (iso: string) => {
  const [h, m] = clock(iso).split(":").map(Number);
  return h + m / 60;
};

/** A tactile object set inline in the headline, sized in em so it scales with the type. */
function Chip({ children, tone = "plain", className = "" }: { children: ReactNode; tone?: "plain" | "refuse" | "legal"; className?: string }) {
  const toneCls =
    tone === "refuse" ? "border-refuse bg-refuse-soft text-refuse" : tone === "legal" ? "border-legal bg-legal-soft text-legal" : "border-line-strong bg-surface text-ink";
  return (
    <span
      className={"nx-chip mx-[0.06em] inline-flex items-center gap-[0.2em] rounded-[0.3em] border px-[0.24em] py-[0.08em] align-[0.04em] text-[0.8em] leading-none whitespace-nowrap " + toneCls + " " + className}
    >
      {children}
    </span>
  );
}

/** Mini clock face. The hour hand sweeps from one time to another on load (transform only). */
function ClockFace({ from, to }: { from: number; to: number }) {
  const toDeg = (to % 12) * 30;
  let fromDeg = (from % 12) * 30;
  if (fromDeg >= toDeg) fromDeg -= 360;
  const style = { "--from": fromDeg + "deg", "--to": toDeg + "deg" } as CSSProperties;
  return (
    <svg viewBox="0 0 32 32" className="h-[0.86em] w-[0.86em] shrink-0" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="var(--nox-surface)" stroke="currentColor" strokeWidth="2" />
      {Array.from({ length: 12 }, (_, i) => (
        <line key={i} x1="16" y1="4" x2="16" y2={i % 3 === 0 ? 7.5 : 6} stroke="currentColor" strokeWidth={i % 3 === 0 ? 2 : 1.2} transform={"rotate(" + i * 30 + " 16 16)"} />
      ))}
      <line x1="16" y1="16" x2="16" y2="8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" className="nx-hand" style={style} />
      <line x1="16" y1="16" x2="16" y2="5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="2" fill="currentColor" />
    </svg>
  );
}

const SENTENCE = /^(No|Allowed)\. (.+?) would (close|finish) at (\d{2}:\d{2}) and (open|start) at (\d{2}:\d{2}): (.+?) rest, rule is (.+?)\.$/;

/** The rule presets on the dial: UK and EU 11 hours, then the shorter rests some contracts and countries allow. */
export const RULE_PRESETS = [11, 10, 8] as const;

/** The server's answer sentence, refused or allowed, rendered with its numbers as objects. The text content stays word for word. */
function Headline({ check }: { check: CheckResult }) {
  const m = check.message.match(SENTENCE);
  const w = check.worst;
  if (!m || !w) return <>{check.message}</>;
  const [, head, name, finishWord, close, startWord, open, rest, rule] = m;
  const ok = head === "Allowed";
  return (
    <>
      <span className={ok ? "text-legal" : "text-refuse"}>{head}.</span> <Chip>
        <span aria-hidden="true" data-initial={name.slice(0, 1)} className="nx-initial inline-flex h-[1.1em] w-[1.1em] items-center justify-center rounded-full bg-accent text-[0.55em] text-accent-ink" />
        {name}
      </Chip>{" "}
      would {finishWord} at{" "}
      <Chip>
        <NoxLogo className="h-[0.8em] w-[0.8em] shrink-0 text-accent" />
        <span>{close}</span>
      </Chip>{" "}
      and {startWord} at{" "}
      <span className="whitespace-nowrap">
        <Chip>
          <ClockFace from={hourOf(w.prev_shift_end)} to={hourOf(w.next_shift_start)} />
          <span>{open}</span>
        </Chip>
        :
      </span>{" "}
      <Chip tone={ok ? "legal" : "refuse"} className="nx-stamp [animation-delay:1100ms]">
        {ok ? <CheckIcon className="h-[0.6em] w-[0.6em]" /> : <CrossIcon className="h-[0.6em] w-[0.6em]" />}
        {rest}
      </Chip>{" "}
      rest, rule is <Chip>{rule}</Chip>.
    </>
  );
}

export function Hero(props: {
  hero: HeroData | null;
  check: CheckResult | null;
  plain: PlainCheck | null;
  onShowPlainSql: () => void;
  shifts: Shift[];
  rule: number;
  savedRule: number;
  ruleSource: { label: string; url: string };
  deploy: DeployInfo | null;
  checking: boolean;
  onRuleInput: (v: number) => void;
  onRuleCommit: (v: number) => void;
  onTrySwap: () => void;
  trying: boolean;
  notice: Notice;
  onShowSql: () => void;
  onSaveRule: () => void;
  savingRule: boolean;
  topLegal: TopLegal | null;
  onTryTopLegal: () => void;
  tryingTop: boolean;
  /** First name of the coworker the top-legal swap was just made with (sandbox), kept so the button slot stays put. */
  swappedTo: string | null;
  /** True for a short moment after a swap while the board refreshes. */
  settling: boolean;
  onPreset: (v: number) => void;
}) {
  const { hero, check, deploy, plain, topLegal } = props;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimer = useRef<number | undefined>(undefined);
  const copy = async () => {
    if (!check) return;
    // The label flips to "Copied" on the click itself, so sighted users see it at once (the live region tells screen readers).
    setCopied("copied");
    clearTimeout(copyTimer.current);
    const ok = await copyText(shareText(check));
    if (!ok) setCopied("failed");
    // Only resets a label after 2 seconds. No request is made.
    copyTimer.current = window.setTimeout(() => setCopied("idle"), 2000);
  };
  const suggest = !!(check && !check.allowed && topLegal && hero && topLegal.shiftId === hero.shift_id);
  const firstName = topLegal?.workerName ?? "";
  const worst = check?.worst ?? null;
  const prevShift = worst ? props.shifts.find((s) => s.id === worst.prev_shift_id) : undefined;
  const nextShift = worst ? props.shifts.find((s) => s.id === worst.next_shift_id) : undefined;
  const prevStart = worst ? (prevShift?.starts_at ?? new Date(new Date(worst.prev_shift_end).getTime() - 8 * 36e5).toISOString()) : "";
  const nextEnd = worst ? (nextShift?.ends_at ?? new Date(new Date(worst.next_shift_start).getTime() + 8 * 36e5).toISOString()) : "";
  const replay = check ? check.rule + ":" + (worst?.rest_hours ?? "x") + ":" + check.allowed : "none";
  const sandboxHere = !!deploy?.isSandbox && onBreakSite();

  return (
    <section aria-labelledby="hero-title" className="grid min-w-0 grid-cols-1 gap-8 [&>*]:min-w-0 sm:gap-10">
      <div className="grid gap-5 pt-4 sm:pt-10">
        {sandboxHere && <SandboxBanner />}
        <p className="nx-rise inline-flex max-w-full items-start gap-2 justify-self-start rounded-2xl border border-line bg-surface py-1.5 pr-3 pl-1.5 text-sm font-semibold text-muted sm:items-center sm:rounded-full">
          <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[11px] font-normal tracking-wider text-ink uppercase">Swap request</span>
          <span className="min-w-0">
            {hero ? hero.giver.name + " wants to hand over " + day(hero.starts_at) + "'s close, " + clock(hero.starts_at) + " to " + clock(hero.ends_at) + ". " + hero.taker.name + " offers to take it." : "The demo swap"}
          </span>
        </p>
        <h1
          id="hero-title"
          className="font-display max-w-[1120px] text-[clamp(34px,5vw,72px)] leading-[1.14] tracking-[-0.02em] text-ink"
          aria-live="polite"
        >
          {check ? <Headline key={replay} check={check} /> : hero === null ? "The demo shift is gone." : "Checking the swap..."}
        </h1>
        {hero === null && <p className="text-muted">Someone deleted or moved the shift this demo uses. Press Reset sandbox to bring it back.</p>}
        <p className="max-w-[640px] text-[17px] leading-relaxed text-muted sm:text-lg">
          Swap a shift from your phone. Nox says no when either of you would get under {props.savedRule} hours' rest, and shows you the subtraction.
        </p>
        {!sandboxHere && <BreakIt deploy={deploy} />}
      </div>

      {hero && check && (
        <div className="nx-window mt-[104px] rounded-[28px] border border-line-strong bg-surface p-2 sm:mt-0 sm:p-3" data-testid="swap-window">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 pt-1 pb-3 sm:px-3">
            <p className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <NoxLogo className="h-5 w-5 shrink-0 text-accent" />
              <span>Swap check</span>
              {worst && (
                <span className="hidden truncate font-mono text-xs font-normal text-muted sm:inline">
                  {day(worst.prev_shift_end)} into {day(worst.next_shift_start)}
                </span>
              )}
            </p>
            <p className="hidden font-mono text-xs text-muted sm:block">nox_check_swap on Netlify Database</p>
          </div>

          <div className="grid gap-2 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] [&>*]:min-w-0">
            <div className="flex flex-col items-center justify-center gap-3 rounded-[20px] border border-line bg-bg p-4">
              {worst ? (
                <RestDial
                  key={replay}
                  prevStart={prevStart}
                  prevEnd={worst.prev_shift_end}
                  nextStart={worst.next_shift_start}
                  nextEnd={nextEnd}
                  rest={worst.rest_hours}
                  rule={check.rule}
                  allowed={check.allowed}
                  name={worst.worker_name}
                />
              ) : (
                <p className="py-16 text-center text-muted">No shift sits close enough to matter.</p>
              )}
              <RulePresets value={props.rule} checking={props.checking} onPick={props.onPreset} />
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2 [&>*]:min-w-0">
              <article className="nx-rise flex flex-col rounded-[20px] border border-line bg-bg p-4 [animation-delay:250ms] sm:p-5" aria-labelledby="plain-title">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="plain-title" className="text-sm font-semibold text-muted">
                    Plain swap app
                  </h2>
                  <span className="font-mono text-[11px] text-muted uppercase">overlap only</span>
                </div>
                <p className="mt-3 text-[15px]">
                  {hero.giver.name} gives {day(hero.starts_at)}, {clock(hero.starts_at)} to {clock(hero.ends_at)} to {hero.taker.name}.
                </p>
                <p className="font-display mt-4 inline-flex items-center gap-2 self-start rounded-xl border border-line-strong bg-surface px-3 py-2 text-2xl text-ink" data-testid="plain-verdict">
                  {plain === null ? (
                    "Checking..."
                  ) : plain.allowed ? (
                    <>
                      <CheckIcon className="h-5 w-5" /> Swap approved
                    </>
                  ) : (
                    <>
                      <CrossIcon className="h-5 w-5" /> Refused: two shifts at once
                    </>
                  )}
                </p>
                {plain?.allowed && !check.allowed && worst && !worst.overlap && (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-warn">
                    <span aria-hidden="true">!</span> {worst.worker_name} still gets {hours(worst.rest_hours)} of rest.
                  </p>
                )}
                <p className="mt-3 text-sm text-muted">
                  Computed live: one SQL query that only checks {hero.taker.name} is not on another shift at the same time. It never looks at the rest before the next morning.
                </p>
                <div className="mt-auto pt-3">
                  <Button variant="quiet" onClick={props.onShowPlainSql}>
                    Show its SQL
                  </Button>
                </div>
              </article>

              <article
                className={"flex flex-col rounded-[20px] border-2 p-4 sm:p-5 xl:pr-14 " + (check.allowed ? "border-legal bg-legal-soft" : "border-refuse bg-refuse-soft")}
                aria-labelledby="nox-title"
                data-testid="nox-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 id="nox-title" className="flex items-center gap-1.5 text-sm font-semibold">
                    <NoxLogo className="h-4 w-4 text-accent" /> Nox
                  </h2>
                  <span key={replay} className="nx-stamp inline-flex [animation-delay:1200ms]">
                    <StatusPill allowed={check.allowed} size="lg" />
                  </span>
                </div>
                {worst ? (
                  <>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <div>
                        <dt className="text-muted">{worst.worker_name} finishes</dt>
                        <dd className="font-display text-3xl">{clock(worst.prev_shift_end)}</dd>
                        <dd className="text-muted">{day(worst.prev_shift_end)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">and starts again</dt>
                        <dd className="font-display text-3xl">{clock(worst.next_shift_start)}</dd>
                        <dd className="text-muted">{day(worst.next_shift_start)}</dd>
                      </div>
                    </dl>
                    <p className="mt-3 text-[15px]">
                      <strong className="tabular">{clock(worst.next_shift_start)}</strong> minus <strong className="tabular">{clock(worst.prev_shift_end)}</strong> the night before is{" "}
                      <strong className={check.allowed ? "text-legal" : "text-refuse"}>{hours(worst.rest_hours)}</strong> of rest. The rule is {hours(check.rule)}.
                    </p>
                  </>
                ) : (
                  <p className="mt-3">No shift sits close enough to matter.</p>
                )}
                {suggest && topLegal && (
                  <p className="mt-3 rounded-xl border border-legal bg-surface px-3 py-2 text-[15px]" data-testid="top-legal">
                    <span className="font-semibold text-legal">No, but this one works.</span> Next best legal swap:{" "}
                    <strong>{firstName}</strong> can take it
                    {topLegal.shortestRestHours === null ? " (no shift close by)" : " (" + hours(topLegal.shortestRestHours) + " rest)"}.
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  <Button variant="primary" onClick={copy} data-testid="copy-refusal">
                    {copied === "copied" ? (
                      <>
                        <CheckIcon /> Copied
                      </>
                    ) : copied === "failed" ? (
                      "Copy failed"
                    ) : check.allowed ? (
                      "Copy result"
                    ) : (
                      "Copy refusal"
                    )}
                  </Button>
                  {suggest ? (
                    <Button
                      variant="secondary"
                      onClick={props.onTryTopLegal}
                      busy={props.tryingTop}
                      disabled={props.settling || props.trying}
                      busyLabel="Checking rest..."
                      data-testid="try-top-legal"
                    >
                      <CheckIcon /> {deploy?.isProduction ? "Try " + firstName + "'s swap" : "Swap with " + firstName + " instead"}
                    </Button>
                  ) : props.swappedTo ? (
                    <Button variant="secondary" disabled data-testid="swapped-to">
                      <CheckIcon /> Swapped to {props.swappedTo}
                    </Button>
                  ) : null}
                  <Button variant="secondary" onClick={props.onTrySwap} busy={props.trying} disabled={props.tryingTop || props.settling} busyLabel="Checking rest...">
                    Try this swap for real
                  </Button>
                  <Button variant="secondary" onClick={props.onShowSql}>
                    Show the SQL
                  </Button>
                </div>
                <p className="sr-only" aria-live="polite">
                  {copied === "copied" ? "Copied to the clipboard." : ""}
                </p>
                <NoticeLine notice={props.notice} />
              </article>
            </div>
          </div>

          {worst && (
            <div className="mt-2">
              <Timeline
                prevStart={prevStart}
                prevEnd={worst.prev_shift_end}
                nextStart={worst.next_shift_start}
                nextEnd={nextEnd}
                prevLabel={(worst.prev_label ?? "Shift") + " " + clock(prevShift?.starts_at ?? worst.prev_shift_end) + " to " + clock(worst.prev_shift_end)}
                nextLabel={(worst.next_label ?? "Shift") + " " + clock(worst.next_shift_start) + " to " + clock(nextShift?.ends_at ?? worst.next_shift_start)}
                rest={worst.rest_hours}
                rule={check.rule}
                allowed={check.allowed}
                name={worst.worker_name}
              />
            </div>
          )}
          <div className="mt-2">
            <RuleControl {...props} />
          </div>
        </div>
      )}

      {!(hero && check) && <RuleControl {...props} />}
    </section>
  );
}

/** 11h / 10h / 8h on the dial. A what-if: it re-runs the read-only check, it never saves the rule. */
function RulePresets({ value, checking, onPick }: { value: number; checking: boolean; onPick: (v: number) => void }) {
  return (
    // Left aligned on a phone: the fixed Netlify badge sits bottom right and must not cover 10h or 8h while scrolling.
    <div className="flex flex-col items-start gap-1.5 -ml-2 self-start sm:ml-0 sm:items-center sm:self-center">
      <div role="group" aria-label="Rest rule presets" className="inline-flex rounded-xl border border-line-strong bg-surface p-0.5 sm:p-1" data-testid="rule-presets">
        {RULE_PRESETS.map((v) => {
          const on = value === v;
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              aria-label={v + "h minimum rest"}
              onClick={() => onPick(v)}
              className={"nx-press min-h-11 min-w-11 rounded-lg px-2 font-mono text-sm font-semibold sm:min-w-14 sm:px-3 " + (on ? "bg-ink text-bg" : "text-ink hover:bg-surface-2")}
            >
              {v}h
            </button>
          );
        })}
      </div>
      <p className="text-left text-xs text-muted sm:text-center">{checking ? "Re-running the SQL check..." : "Rule presets: 11h UK and EU, 10h, 8h"}</p>
    </div>
  );
}

function SandboxBanner() {
  return (
    <div className="rounded-[20px] border-2 border-warn bg-warn-soft p-4" data-testid="sandbox-banner">
      <p className="font-bold">You're in a separate database branch. The live site is not affected.</p>
      <p className="mt-1 text-sm">Delete shifts, change the rule, run the race. Reset sandbox puts everything back.</p>
      <a href="#sandbox" className="nx-press mt-3 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 font-semibold text-accent-ink">
        Go to the sandbox controls
      </a>
    </div>
  );
}

function BreakIt({ deploy }: { deploy: DeployInfo | null }) {
  // On a phone the two buttons stack, left aligned, with the notes above them, so the bottom right corner of the
  // first screen (where Netlify's fixed badge sits) only ever holds empty space, never the refusal or the dial.
  return (
    <div className="grid gap-3">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <a
          href={BREAK_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="break-it"
          className="nx-press inline-flex min-h-12 items-center gap-2 rounded-xl bg-ink px-5 text-base font-semibold text-bg"
        >
          Try to break it
          <span aria-hidden="true">→</span>
          <span className="sr-only"> (opens the sandbox in a new tab)</span>
        </a>
        <a href="#finder" className="nx-press inline-flex min-h-12 items-center rounded-xl border border-line-strong bg-surface px-5 text-base font-semibold text-ink hover:bg-surface-2">
          Find a legal swap
        </a>
      </div>
      <p className="order-first text-sm text-muted sm:order-none">
        <strong className="font-semibold text-ink">Think the check is wrong?</strong> A copy of this site on its own Netlify Database branch. Delete shifts, race two swaps, then reset.
      </p>
      {deploy?.isSandbox && <p className="order-first text-sm text-muted sm:order-none">This review build also runs on its own database branch, so the live site is safe here too.</p>}
    </div>
  );
}

function RuleControl(props: {
  rule: number;
  savedRule: number;
  ruleSource: { label: string; url: string };
  deploy: DeployInfo | null;
  checking: boolean;
  onRuleInput: (v: number) => void;
  onRuleCommit: (v: number) => void;
  onSaveRule: () => void;
  savingRule: boolean;
  check: CheckResult | null;
}) {
  const { rule } = props;
  const commit = (v: number) => props.onRuleCommit(v);
  return (
    <div className="rounded-[20px] border border-line bg-bg p-4 sm:p-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-[220px] flex-1">
          <label htmlFor="rule-range" className="text-sm font-semibold">
            Minimum rest between shifts
          </label>
          <input
            id="rule-range"
            type="range"
            min={0}
            max={24}
            step={0.5}
            value={rule}
            onChange={(e) => props.onRuleInput(Number(e.target.value))}
            onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
            className="mt-2 h-11 w-full"
            aria-label="Minimum rest between shifts, in hours"
            aria-describedby="rule-help"
          />
        </div>
        <div>
          <label htmlFor="rule-number" className="sr-only">
            Rest hours
          </label>
          <div className="flex items-center gap-2">
            <input
              id="rule-number"
              type="number"
              aria-label="Rest hours"
              inputMode="decimal"
              min={0}
              max={24}
              step={0.5}
              value={rule}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (e.target.value !== "" && v >= 0 && v <= 24) {
                  props.onRuleInput(v);
                  commit(v);
                }
              }}
              className="h-11 w-24 rounded-lg border border-line-strong bg-surface px-3 text-lg font-bold tabular text-ink"
            />
            <span className="text-sm text-muted">hours</span>
          </div>
        </div>
        <p className="flex min-h-11 basis-full items-center gap-2 text-sm font-semibold" aria-live="polite">
          {props.checking ? (
            <span className="text-muted">Re-running the SQL check...</span>
          ) : props.check ? (
            props.check.allowed ? (
              <span className="inline-flex items-center gap-1 text-legal">
                <CheckIcon /> Allowed at {props.check.rule} hours
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-refuse">
                <CrossIcon /> Refused at {props.check.rule} hours
              </span>
            )
          ) : null}
        </p>
      </div>
      <div id="rule-help" className="mt-2 space-y-1 text-sm text-muted">
        <p>
          Default 11 hours:{" "}
          <a href={props.ruleSource.url} className="font-semibold text-ink underline underline-offset-4" target="_blank" rel="noopener noreferrer">
            UK daily rest rule
          </a>
          . Rest rules differ by country and contract, so Nox lets you set yours.
        </p>
        <p>
          This slider is a what-if check. Swaps you make are checked against the saved rule: <strong className="text-ink">{props.savedRule} hours</strong>.
        </p>
      </div>
      {!props.deploy?.isProduction && rule !== props.savedRule && (
        <Button className="mt-3" variant="secondary" onClick={props.onSaveRule} busy={props.savingRule}>
          Save {rule} hours as the rule here
        </Button>
      )}
    </div>
  );
}

function Timeline(p: {
  prevStart: string;
  prevEnd: string;
  nextStart: string;
  nextEnd: string;
  prevLabel: string;
  nextLabel: string;
  rest: number;
  rule: number;
  allowed: boolean;
  name: string;
}) {
  const box = useRef<HTMLElement>(null);
  const [W, setW] = useState(720);
  // Measure before the first paint so the chart never changes height after it shows (no layout shift).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setW(Math.max(280, Math.round(el.clientWidth - 2)));
    // Re-measure only when the box changes size (rotation, resize). No timers.
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth - 2))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const compact = W < 560;
  const t = (iso: string) => new Date(iso).getTime();
  const H = 36e5;
  const start = Math.min(t(p.prevStart), t(p.prevEnd) - 8 * H) - H;
  const end = Math.max(t(p.nextEnd), t(p.prevEnd) + p.rule * H, t(p.nextStart) + 2 * H) + H;
  const PAD = 14;
  const x = (ms: number) => PAD + ((ms - start) / (end - start)) * (W - 2 * PAD);
  const step = (compact ? 6 : 3) * H;
  const ticks: number[] = [];
  for (let h = Math.ceil(start / step) * step; h <= end; h += step) ticks.push(h);
  const midnights: number[] = [];
  for (let h = Math.ceil(start / H) * H; h <= end; h += H) {
    if (dayKey(new Date(h - 1).toISOString()) !== dayKey(new Date(h).toISOString())) midnights.push(h);
  }
  const gapColor = p.allowed ? "var(--nox-legal)" : "var(--nox-refuse)";
  const gapSoft = p.allowed ? "var(--nox-legal-soft)" : "var(--nox-refuse-soft)";
  const ruleEnd = t(p.prevEnd) + p.rule * H;
  const overlap = p.rest < 0;
  const gx1 = x(Math.min(t(p.prevEnd), t(p.nextStart)));
  const gx2 = x(Math.max(t(p.prevEnd), t(p.nextStart)));
  const barY = compact ? 46 : 34;
  const Hgt = compact ? 190 : 170;
  const ruleY = barY + 58;
  const axisY = Hgt - 28;
  const fs = 13;
  return (
    <figure ref={box} className="rounded-[20px] border border-line bg-bg p-3 sm:p-4">
      <svg
        viewBox={`0 0 ${W} ${Hgt}`}
        width="100%"
        className="block h-auto"
        role="img"
        aria-label={`${p.name}: ${p.prevLabel}, then ${p.nextLabel}. ${p.rest} hours of rest between them. The rule asks for ${p.rule} hours, so the earliest legal start is ${clock(new Date(ruleEnd).toISOString())}.`}
      >
        {midnights.map((m) => (
          <g key={m}>
            <line x1={x(m)} x2={x(m)} y1={compact ? 30 : 8} y2={axisY} stroke="var(--nox-line-strong)" strokeDasharray="3 4" />
            {!compact && (
              <text x={x(m) + 4} y={18} fontSize={12} fill="var(--nox-muted)">
                Midnight
              </text>
            )}
          </g>
        ))}
        <rect x={x(t(p.prevStart))} y={barY} width={Math.max(2, x(t(p.prevEnd)) - x(t(p.prevStart)))} height={34} rx={6} fill="var(--nox-surface-2)" stroke="var(--nox-line-strong)" />
        <rect x={x(t(p.nextStart))} y={barY} width={Math.max(2, x(t(p.nextEnd)) - x(t(p.nextStart)))} height={34} rx={6} fill="var(--nox-surface-2)" stroke="var(--nox-line-strong)" />
        {compact ? (
          <>
            <text x={x(t(p.prevStart))} y={barY - 26} fontSize={fs} fontWeight={600} fill="var(--nox-ink)">
              {p.prevLabel}
            </text>
            <text x={x(t(p.nextEnd))} y={barY - 8} fontSize={fs} fontWeight={600} textAnchor="end" fill="var(--nox-ink)">
              {p.nextLabel}
            </text>
          </>
        ) : (
          <>
            <text x={x(t(p.prevStart)) + 8} y={barY + 22} fontSize={fs} fontWeight={600} fill="var(--nox-ink)">
              {p.prevLabel}
            </text>
            <text x={x(t(p.nextStart)) + 8} y={barY + 22} fontSize={fs} fontWeight={600} fill="var(--nox-ink)">
              {p.nextLabel}
            </text>
          </>
        )}
        {!overlap && (
          <>
            <rect x={gx1} y={barY} width={Math.max(2, gx2 - gx1)} height={34} fill={gapSoft} stroke={gapColor} strokeWidth={2} />
            <text x={(gx1 + gx2) / 2} y={barY + 22} fontSize={14} fontWeight={700} textAnchor="middle" fill={gapColor}>
              {compact ? `${p.rest} h` : `${p.rest} h rest`}
            </text>
          </>
        )}
        <line x1={x(t(p.prevEnd))} x2={x(ruleEnd)} y1={ruleY} y2={ruleY} stroke="var(--nox-ink)" strokeWidth={2} strokeDasharray="6 4" />
        <line x1={x(t(p.prevEnd))} x2={x(t(p.prevEnd))} y1={ruleY - 8} y2={ruleY + 8} stroke="var(--nox-ink)" strokeWidth={2} />
        <line x1={x(ruleEnd)} x2={x(ruleEnd)} y1={ruleY - 8} y2={ruleY + 8} stroke="var(--nox-ink)" strokeWidth={2} />
        <text x={compact ? W / 2 : (x(t(p.prevEnd)) + x(ruleEnd)) / 2} y={ruleY + 24} fontSize={fs} textAnchor="middle" fill="var(--nox-ink)">
          Rule: {p.rule} h, earliest legal start {clock(new Date(ruleEnd).toISOString())}
        </text>
        <line x1={PAD} x2={W - PAD} y1={axisY} y2={axisY} stroke="var(--nox-line-strong)" />
        {ticks.map((h) => (
          <text key={h} x={x(h)} y={axisY + 18} fontSize={12} textAnchor="middle" fill="var(--nox-muted)">
            {clock(new Date(h).toISOString())}
          </text>
        ))}
      </svg>
      <figcaption className="mt-1 text-sm text-muted">
        {day(p.prevEnd)} into {day(p.nextStart)}. The dashed line at 00:00 is midnight. The shaded gap is the rest {p.name} would get. The bracket below it is the rule.
      </figcaption>
    </figure>
  );
}
