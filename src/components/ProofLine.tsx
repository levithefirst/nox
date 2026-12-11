import { stamp } from "../format";
import type { Board } from "../types";

export const CLAIMS =
  "Nox is not legal advice, and 11 hours is not the rule everywhere, so the rule is editable and shows its source. The demo schedule and its refusals are seeded. The photo import only proposes rows.";

export function ProofLine({ counts }: { counts: Board["counts"] | null }) {
  const n = counts?.seeded_refused ?? "...";
  return (
    <section aria-labelledby="proof-title" className="rounded-[28px] bg-band p-5 text-band-ink sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="proof-title" className="font-mono text-xs font-normal tracking-wider uppercase">
          Proof Line
        </h2>
        <p className="font-mono text-xs opacity-90">as of {counts ? stamp(counts.as_of) : "..."}, read when this page loaded</p>
      </div>
      <div className="mt-5 grid gap-px overflow-hidden rounded-2xl border border-white/20 bg-white/20 sm:grid-cols-3">
        <div className="bg-band p-4">
          <p className="text-sm">Seeded demo</p>
          <p className="font-display mt-1 text-5xl">{counts?.seeded_requests ?? "..."}</p>
          <p className="text-sm opacity-90">swap requests</p>
        </div>
        <div className="bg-band p-4">
          <p className="text-sm">Refused by the 11-hour rule</p>
          <p className="font-display mt-1 text-5xl">{n}</p>
          <p className="text-sm opacity-90">
            {counts?.seeded_requests ?? "..."} swap requests, {n} refused
          </p>
        </div>
        <div className="bg-band p-4">
          <p className="text-sm">Live refusals on this site</p>
          <p className="font-display mt-1 text-5xl">{counts?.live_refused ?? "..."}</p>
          <p className="text-sm opacity-90">from real visits, counted separately</p>
        </div>
      </div>
      <p className="mt-5 max-w-4xl text-[15px] leading-relaxed">
        Seeded demo data: a 30-day schedule, {counts?.seeded_people ?? 12} people, {counts?.seeded_requests ?? 40} swap requests, {n} refused for breaking the 11-hour rest rule, each showing both
        shift times so you can re-check it by subtracting. Live refusals from real visits are counted separately on the site: {counts?.live_refused ?? "..."} as of{" "}
        {counts ? stamp(counts.as_of) : "..."}.
      </p>
    </section>
  );
}

export function Claims() {
  return (
    <section aria-labelledby="claims-title" className="rounded-[24px] border border-line-strong bg-surface p-4 sm:p-8">
      <h2 id="claims-title" className="font-display text-2xl">
        What we do not claim
      </h2>
      <p className="mt-2 max-w-3xl text-[15px] leading-relaxed">{CLAIMS}</p>
    </section>
  );
}
