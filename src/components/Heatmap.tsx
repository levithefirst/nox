import { useMemo } from "react";
import { day, dayKey, shortHours, statusFor, WINDOW_DAYS, type Status } from "../format";
import type { Shift, Worker } from "../types";
import { CrossIcon, WarnIcon } from "./ui";

export interface Cell {
  worker: Worker;
  dayIso: string;
  shifts: Shift[];
  rest: number | null;
  status: Status | "off" | "first";
}

export function useCells(shifts: Shift[], workers: Worker[], rule: number) {
  return useMemo(() => {
    const byKey = new Map<string, Shift[]>();
    for (const s of shifts) {
      const k = `${s.worker_id}|${dayKey(s.starts_at)}`;
      const list = byKey.get(k) ?? [];
      list.push(s);
      byKey.set(k, list);
    }
    const rows = workers
      .filter((w) => w.is_seeded || shifts.some((s) => s.worker_id === w.id))
      .map((w) => ({
        worker: w,
        cells: WINDOW_DAYS.map((d): Cell => {
          const list = byKey.get(`${w.id}|${dayKey(d)}`) ?? [];
          const rests = list.map((s) => s.rest_before).filter((r): r is number => r !== null);
          const rest = rests.length ? Math.min(...rests) : null;
          const status = list.length === 0 ? "off" : rest === null ? "first" : statusFor(rest, rule);
          return { worker: w, dayIso: d, shifts: list, rest, status };
        }),
      }));
    const counts = { refused: 0, warn: 0 };
    rows.forEach((r) => r.cells.forEach((c) => c.status === "refused" ? counts.refused++ : c.status === "warn" ? counts.warn++ : null));
    return { rows, counts };
  }, [shifts, workers, rule]);
}

const cellClass: Record<Cell["status"], string> = {
  refused: "cell-refused bg-refuse-soft text-refuse font-bold border-refuse",
  warn: "cell-warn bg-warn-soft text-warn font-semibold border-warn",
  legal: "bg-surface text-ink border-line",
  first: "bg-surface text-muted border-line",
  off: "bg-surface-2 text-muted border-transparent",
};

function describeCell(c: Cell, rule: number) {
  const when = day(c.dayIso);
  if (c.status === "off") return `${c.worker.name}, ${when}: off`;
  const shift = c.shifts.map((s) => s.label).join(" and ");
  if (c.status === "first") return `${c.worker.name}, ${when}: ${shift}, first shift in view`;
  const verdict = c.status === "refused" ? `under the ${rule} hour rule, refused` : c.status === "warn" ? `within 1 hour of the rule, tight` : "legal";
  return `${c.worker.name}, ${when}: ${shift}, ${c.rest} hours' rest before it, ${verdict}`;
}

export function Heatmap(props: {
  shifts: Shift[];
  workers: Worker[];
  rule: number;
  selected: { workerId: number; dayIso: string } | null;
  onSelect: (c: Cell) => void;
  highlightShiftId: number | null;
}) {
  const { rows, counts } = useCells(props.shifts, props.workers, props.rule);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" aria-label="Legend">
        <span className="inline-flex items-center gap-1.5">
          <span className="cell-refused inline-flex h-6 w-8 items-center justify-center rounded border border-refuse bg-refuse-soft text-xs font-bold text-refuse">8</span>
          Refused: under {props.rule} h
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="cell-warn inline-flex h-6 w-8 items-center justify-center rounded border border-warn bg-warn-soft text-xs font-semibold text-warn">11</span>
          Tight: within 1 h of the rule
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex h-6 w-8 items-center justify-center rounded border border-line bg-surface text-xs">16</span>
          Legal
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex h-6 w-8 items-center justify-center rounded bg-surface-2 text-xs text-muted">·</span>
          Off
        </span>
      </div>
      <p className="mb-3 text-sm font-semibold" aria-live="polite">
        <span className="inline-flex items-center gap-1 text-refuse">
          <CrossIcon /> {counts.refused} refused
        </span>
        <span className="mx-2 text-muted">·</span>
        <span className="inline-flex items-center gap-1 text-warn">
          <WarnIcon /> {counts.warn} tight
        </span>
        <span className="font-normal text-muted"> at {props.rule} hours. Each number is the rest before that day's shift.</span>
      </p>
      <div className="overflow-x-auto rounded-xl border border-line" tabIndex={0} aria-label="Rest heatmap, scroll sideways for more days">
        <table className="border-separate border-spacing-0 text-xs">
          <caption className="sr-only">Shortest rest before each shift, 12 people by 30 days, from Monday 14 December 2026</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-surface px-2 py-1 text-left font-semibold">
                Person
              </th>
              {WINDOW_DAYS.map((d, i) => (
                <th key={d} scope="col" className={`px-0.5 py-1 text-center font-medium ${i === 0 ? "text-accent" : "text-muted"}`}>
                  <span className="block">{day(d).slice(0, 2)}</span>
                  <span className="block tabular">{new Date(d).getUTCDate()}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.worker.id}>
                <th scope="row" className="sticky left-0 z-10 bg-surface px-2 py-0.5 text-left text-sm font-semibold whitespace-nowrap">
                  {r.worker.name}
                </th>
                {r.cells.map((c) => {
                  const sel = props.selected?.workerId === c.worker.id && props.selected.dayIso === c.dayIso;
                  const hl = props.highlightShiftId !== null && c.shifts.some((s) => s.id === props.highlightShiftId);
                  return (
                    <td key={c.dayIso} className="p-0.5">
                      <button
                        type="button"
                        onClick={() => props.onSelect(c)}
                        aria-pressed={sel}
                        aria-label={describeCell(c, props.rule)}
                        className={`flex h-11 w-11 items-center justify-center rounded border tabular md:h-9 md:w-9 ${cellClass[c.status]} ${
                          sel ? "ring-2 ring-focus ring-offset-1" : ""
                        } ${hl ? "outline-2 outline-accent outline-dashed" : ""}`}
                      >
                        {c.status === "off" ? "·" : c.status === "first" ? c.shifts[0].label[0] : shortHours(c.rest)}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
