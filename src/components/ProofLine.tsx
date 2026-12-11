import { stamp } from "../format";
import type { Board } from "../types";

export const CLAIMS =
  "Nox is not legal advice, and 11 hours is not the rule everywhere, so the rule is editable and shows its source. The demo schedule and its refusals are seeded. The photo import only proposes rows.";

export function ProofLine({ counts }: { counts: Board["counts"] | null }) {
  const n = counts?.seeded_refused ?? "...";
  return (
    <section aria-labelledby="proof-title" className="rounded-2xl bg-band p-4 text-band-ink sm:p-6">
      <h2 id="proof-title" className="text-sm font-bold tracking-wide uppercase">
        Proof Line
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-white/20 p-3">
          <p className="text-sm">Seeded demo</p>
          <p className="mt-1 text-2xl font-extrabold tabular">
            {counts?.seeded_requests ?? "..."} swap requests, {n} refused
          </p>
        </div>
        <div className="rounded-xl border border-white/20 p-3">
          <p className="text-sm">Live refusals on this site</p>
          <p className="mt-1 text-2xl font-extrabold tabular">{counts?.live_refused ?? "..."}</p>
          <p className="text-sm opacity-90">as of {counts ? stamp(counts.as_of) : "..."}, read when this page loaded</p>
        </div>
      </div>
      <p className="mt-3 text-[15px] leading-relaxed">
        Seeded demo data: a 30-day schedule, {counts?.seeded_people ?? 12} people, {counts?.seeded_requests ?? 40} swap requests, {n} refused for breaking the 11-hour rest rule, each showing both
        shift times so you can re-check it by subtracting. Live refusals from real visits are counted separately on the site: {counts?.live_refused ?? "..."} as of{" "}
        {counts ? stamp(counts.as_of) : "..."}.
      </p>
    </section>
  );
}

export function Claims() {
  return (
    <section aria-labelledby="claims-title" className="rounded-2xl border border-line-strong bg-surface p-4 sm:p-6">
      <h2 id="claims-title" className="text-lg font-bold">
        What we do not claim
      </h2>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed">{CLAIMS}</p>
    </section>
  );
}
