import { useLayoutEffect, useRef, useState } from "react";
import type { CheckResult, DeployInfo, Hero as HeroData, PlainCheck, Shift } from "../types";
import { clock, day, dayKey, hours } from "../format";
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
  const math = w && !w.overlap ? ` ${clock(w.next_shift_start)} minus ${clock(w.prev_shift_end)} the night before is ${hours(w.rest_hours)} of rest.` : "";
  return `Nox ${check.allowed ? "allowed" : "refused"} this swap. ${body}${math} Check it yourself: ${SITE_URL}`;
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
}) {
  const { hero, check, deploy, plain } = props;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    if (!check) return;
    const ok = await copyText(shareText(check));
    setCopied(ok ? "copied" : "failed");
    // Only resets a label. No request is made.
    setTimeout(() => setCopied("idle"), 2500);
  };
  const worst = check?.worst ?? null;
  const prevShift = worst ? props.shifts.find((s) => s.id === worst.prev_shift_id) : undefined;
  const nextShift = worst ? props.shifts.find((s) => s.id === worst.next_shift_id) : undefined;

  return (
    <section aria-labelledby="hero-title" className="grid min-w-0 grid-cols-1 gap-5 [&>*]:min-w-0">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr] lg:items-end [&>*]:min-w-0">
        <div>
          <p className="text-sm font-semibold text-muted">
            {hero ? `${hero.giver.name} wants to hand over ${day(hero.starts_at)}'s close, ${clock(hero.starts_at)} to ${clock(hero.ends_at)}. ${hero.taker.name} offers to take it.` : "The demo swap"}
          </p>
          <h1 id="hero-title" className="mt-2 text-[28px] leading-[1.15] font-extrabold tracking-tight sm:text-4xl" aria-live="polite">
            {check ? check.message : hero === null ? "The demo shift is gone." : "Checking the swap..."}
          </h1>
          {hero === null && (
            <p className="mt-2 text-muted">Someone deleted or moved the shift this demo uses. Press Reset sandbox to bring it back.</p>
          )}
        </div>
        <BreakIt deploy={deploy} />
      </div>

      {check && worst && (
        <Timeline
          prevStart={prevShift?.starts_at ?? new Date(new Date(worst.prev_shift_end).getTime() - 8 * 36e5).toISOString()}
          prevEnd={worst.prev_shift_end}
          nextStart={worst.next_shift_start}
          nextEnd={nextShift?.ends_at ?? new Date(new Date(worst.next_shift_start).getTime() + 8 * 36e5).toISOString()}
          prevLabel={`${worst.prev_label ?? "Shift"} ${clock(prevShift?.starts_at ?? worst.prev_shift_end)} to ${clock(worst.prev_shift_end)}`}
          nextLabel={`${worst.next_label ?? "Shift"} ${clock(worst.next_shift_start)} to ${clock(nextShift?.ends_at ?? worst.next_shift_start)}`}
          rest={worst.rest_hours}
          rule={check.rule}
          allowed={check.allowed}
          name={worst.worker_name}
        />
      )}

      {hero && check && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 [&>*]:min-w-0">
          <article className="rounded-2xl border border-line bg-surface p-4" aria-labelledby="plain-title">
            <h2 id="plain-title" className="text-sm font-semibold text-muted">
              Plain swap app
            </h2>
            <p className="mt-2 text-[15px]">
              {hero.giver.name} gives {day(hero.starts_at)}, {clock(hero.starts_at)} to {clock(hero.ends_at)} to {hero.taker.name}.
            </p>
            <p className="mt-3 inline-flex items-center gap-2 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 font-semibold" data-testid="plain-verdict">
              {plain === null ? (
                "Checking..."
              ) : plain.allowed ? (
                <>
                  <CheckIcon /> Swap approved
                </>
              ) : (
                <>
                  <CrossIcon /> Refused: two shifts at once
                </>
              )}
            </p>
            <p className="mt-3 text-sm text-muted">
              Computed live: one SQL query that only checks {hero.taker.name} is not on another shift at the same time. It never looks at the rest before the next
              morning.
            </p>
            <Button className="mt-3" variant="quiet" onClick={props.onShowPlainSql}>
              Show its SQL
            </Button>
          </article>
          <article
            className={`rounded-2xl border-2 p-4 ${check.allowed ? "border-legal bg-legal-soft" : "border-refuse bg-refuse-soft"}`}
            aria-labelledby="nox-title"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="nox-title" className="text-sm font-semibold">
                Nox
              </h2>
              <StatusPill allowed={check.allowed} />
            </div>
            {worst ? (
              <>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-muted">{worst.worker_name} finishes</dt>
                    <dd className="text-lg font-bold tabular">{clock(worst.prev_shift_end)}</dd>
                    <dd className="text-muted">{day(worst.prev_shift_end)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">and starts again</dt>
                    <dd className="text-lg font-bold tabular">{clock(worst.next_shift_start)}</dd>
                    <dd className="text-muted">{day(worst.next_shift_start)}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-[15px]">
                  <strong className="tabular">{clock(worst.next_shift_start)}</strong> minus <strong className="tabular">{clock(worst.prev_shift_end)}</strong> the night before
                  is <strong className={check.allowed ? "text-legal" : "text-refuse"}>{hours(worst.rest_hours)}</strong> of rest. The rule is {hours(check.rule)}.
                </p>
              </>
            ) : (
              <p className="mt-3">No shift sits close enough to matter.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={props.onShowSql}>
                Show the SQL
              </Button>
              <Button variant="secondary" onClick={props.onTrySwap} busy={props.trying} busyLabel="Checking rest...">
                Try this swap for real
              </Button>
              <Button variant="secondary" onClick={copy} data-testid="copy-refusal">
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
            </div>
            <p className="sr-only" aria-live="polite">
              {copied === "copied" ? "Copied to the clipboard." : ""}
            </p>
            <NoticeLine notice={props.notice} />
          </article>
        </div>
      )}

      <RuleControl {...props} />
    </section>
  );
}

function BreakIt({ deploy }: { deploy: DeployInfo | null }) {
  if (deploy?.isSandbox && onBreakSite()) {
    return (
      <div className="rounded-2xl border-2 border-warn bg-warn-soft p-4">
        <p className="font-bold">You're in a separate database branch. The live site is not affected.</p>
        <p className="mt-1 text-sm">Delete shifts, change the rule, run the race. Reset sandbox puts everything back.</p>
        <a href="#sandbox" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink">
          Go to the sandbox controls
        </a>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="font-bold">Think the check is wrong? Try to break it.</p>
      <p className="mt-1 text-sm text-muted">A copy of this site on its own Netlify Database branch. Delete shifts, race two swaps, then reset.</p>
      <a
        href={BREAK_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="break-it"
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent px-4 font-semibold text-accent-ink"
      >
        Try to break it
        <span aria-hidden="true">→</span>
        <span className="sr-only"> (opens the sandbox in a new tab)</span>
      </a>
      {deploy?.isSandbox && <p className="mt-2 text-sm text-muted">This review build also runs on its own database branch, so the live site is safe here too.</p>}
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
    <div className="rounded-2xl border border-line bg-surface p-4">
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
    <figure ref={box} className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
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
