import { useState } from "react";
import { clock, day, hours, stamp } from "../format";
import type { Refusal, SqlShown } from "../types";
import { CrossIcon } from "./ui";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "seed", label: "Seeded" },
  { key: "simulation", label: "Race demo" },
] as const;

export function Refusals({ refusals, onSql }: { refusals: Refusal[]; onSql: (s: SqlShown) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [limit, setLimit] = useState(8);
  const list = refusals.filter((r) => filter === "all" || r.source === filter);
  return (
    <div>
      <div role="group" aria-label="Filter refusals" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${filter === f.key ? "border-ink bg-ink text-bg" : "border-line-strong bg-surface text-ink"}`}
          >
            {f.label} ({refusals.filter((r) => f.key === "all" || r.source === f.key).length})
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="mt-3 rounded-lg border border-line-strong bg-surface-2 p-3 text-sm">
          {filter === "live" ? "No live refusals yet. Press \"Try this swap for real\" at the top and yours will be the first." : "Nothing here yet."}
        </p>
      ) : (
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {list.slice(0, limit).map((r) => (
            <li key={r.id} className="rounded-xl border border-line bg-surface p-3">
              <p className="flex items-start gap-2 font-semibold">
                <CrossIcon className="mt-1 h-4 w-4 shrink-0 text-refuse" />
                <span>{r.message}</span>
              </p>
              <p className="mt-1 text-sm text-muted tabular">
                {day(r.prev_shift_end)} {clock(r.prev_shift_end)} to {day(r.next_shift_start)} {clock(r.next_shift_start)} = {r.rest_hours < 0 ? `${hours(-r.rest_hours)} of overlap` : hours(r.rest_hours)}. Rule {r.rule_hours} h.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="rounded-full border border-line-strong px-2 py-0.5 font-semibold">{r.source === "seed" ? "Seeded" : r.source === "live" ? "Live" : "Race demo"}</span>
                <span>Swap #{r.swap_request_id}</span>
                {r.source !== "seed" && <span>{stamp(r.created_at)}</span>}
                <button
                  type="button"
                  className="ml-auto min-h-11 rounded-lg px-2 font-semibold text-ink underline underline-offset-4"
                  onClick={() =>
                    onSql({
                      title: `refusal for swap #${r.swap_request_id}`,
                      text: r.sql_text,
                      params: r.sql_params,
                      highlight: { times: [`${day(r.prev_shift_end)} ${clock(r.prev_shift_end)}`, `${day(r.next_shift_start)} ${clock(r.next_shift_start)}`], rest: r.rest_hours },
                    })
                  }
                >
                  Show the SQL<span className="sr-only"> for swap {r.swap_request_id}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length > limit && (
        <button type="button" onClick={() => setLimit((l) => l + 12)} className="mt-3 min-h-11 rounded-lg border border-line-strong bg-surface px-4 text-sm font-semibold">
          Show more ({list.length - limit} left)
        </button>
      )}
    </div>
  );
}
