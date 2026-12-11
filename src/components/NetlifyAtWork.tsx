import type { Board } from "../types";

/** "4 cached answers in Postgres", plus the cache hits only once there are some. */
export function aiNote(cached: number, hits: number): string {
  if (hits > 0) return cached + " cached in Postgres (" + hits + " cache " + (hits === 1 ? "hit" : "hits") + ")";
  return cached + " cached " + (cached === 1 ? "answer" : "answers") + " in Postgres";
}

/** Netlify Database and Netlify AI Gateway at work, read in the same GET /api/board as the rest of the page. No polling. */
export function NetlifyAtWork({ board }: { board: Board }) {
  const d = board.deploy;
  const p = board.primitive;
  const live = board.counts.live_refused;
  const seeded = board.counts.seeded_refused;
  const items: { label: string; value: string; note: string }[] = [
    { label: "Deploy", value: d.context, note: d.branch ? "git branch " + d.branch : "Netlify deploy context" },
    { label: "Database branch", value: d.isProduction ? "production" : (d.branch ?? d.database), note: "endpoint " + d.database },
    { label: "Swaps checked in SQL", value: String(p.swaps_checked), note: "nox_check_swap, one transaction each" },
    { label: "Refusals stored", value: String(p.refusals_total), note: seeded + " seeded, " + live + " live" },
    { label: "AI Gateway", value: p.ai_live_calls + " live " + (p.ai_live_calls === 1 ? "call" : "calls"), note: aiNote(p.ai_cached_answers, p.ai_cache_hits) },
  ];
  return (
    <section aria-labelledby="netlify-at-work-title" className="rounded-[24px] border border-line bg-surface" data-testid="netlify-at-work">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3 sm:px-6">
        <h2 id="netlify-at-work-title" className="flex items-center gap-2 font-mono text-xs font-normal tracking-wider text-ink uppercase">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-legal" />
          Netlify at work
        </h2>
        <p className="text-xs text-muted">Read from Netlify Database when this page loaded. Nothing refreshes on a timer.</p>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 [&>*]:min-w-0">
        {items.map((it, i) => (
          <div
            key={it.label}
            className={
              "min-w-0 border-line px-4 py-4 sm:px-6 " +
              (i % 2 === 1 ? "border-l " : "") +
              (i >= 2 ? "border-t " : "") +
              "sm:border-t-0 sm:border-l lg:border-t-0 " +
              (i === 0 ? "sm:border-l-0 " : "") +
              (i === 3 ? "sm:border-t sm:border-l-0 lg:border-t-0 lg:border-l " : "") +
              (i === 4 ? "col-span-2 sm:col-span-1 sm:border-t lg:border-t-0 " : "")
            }
          >
            <dt className="font-mono text-[11px] tracking-wider text-muted uppercase">{it.label}</dt>
            <dd className="font-display mt-1 truncate text-[26px] leading-tight" title={it.value}>
              {it.value}
            </dd>
            <dd className="mt-0.5 truncate font-mono text-[11px] text-muted" title={it.note}>
              {it.note}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
