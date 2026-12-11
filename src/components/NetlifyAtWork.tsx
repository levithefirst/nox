import type { Board } from "../types";

/** Netlify Database and Netlify AI Gateway at work, read in the same GET /api/board as the rest of the page. No polling. */
export function NetlifyAtWork({ board }: { board: Board }) {
  const d = board.deploy;
  const p = board.primitive;
  const live = board.counts.live_refused;
  const seeded = board.counts.seeded_refused;
  const items: { label: string; value: string; note: string }[] = [
    { label: "Deploy", value: d.context, note: d.branch ? `git branch ${d.branch}` : "Netlify deploy context" },
    { label: "Database branch", value: d.isProduction ? "production" : (d.branch ?? d.database), note: `endpoint ${d.database}` },
    { label: "Swaps checked in SQL", value: String(p.swaps_checked), note: "nox_check_swap, one transaction each" },
    { label: "Refusals stored", value: String(p.refusals_total), note: `${seeded} seeded, ${live} live` },
    { label: "AI Gateway", value: `${p.ai_live_calls} live ${p.ai_live_calls === 1 ? "call" : "calls"}`, note: `${p.ai_cache_hits} cache hits, ${p.ai_cached_answers} cached answers` },
  ];
  return (
    <section aria-labelledby="netlify-at-work-title" className="rounded-2xl border border-line bg-surface p-4" data-testid="netlify-at-work">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="netlify-at-work-title" className="text-sm font-bold tracking-wide uppercase">
          Netlify at work
        </h2>
        <p className="text-xs text-muted">Read from Netlify Database when this page loaded. Nothing refreshes on a timer.</p>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {items.map((it) => (
          <div key={it.label} className="min-w-0 rounded-xl border border-line bg-surface-2 px-3 py-2">
            <dt className="text-xs font-semibold text-muted">{it.label}</dt>
            <dd className="mt-0.5 truncate text-lg font-extrabold tabular" title={it.value}>
              {it.value}
            </dd>
            <dd className="truncate text-xs text-muted" title={it.note}>
              {it.note}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
