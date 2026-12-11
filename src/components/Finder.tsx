import { useState } from "react";
import { ApiError, postJson } from "../api";
import { clock, day, hours } from "../format";
import type { FinderOption, SqlShown, SwapOutcome } from "../types";
import { Button, CheckIcon, NoticeLine, type Notice } from "./ui";

export function Finder(props: {
  shiftId: number;
  giverName: string;
  shiftStart: string;
  shiftEnd: string;
  rule: number;
  savedRule: number;
  title: string;
  onSql: (s: SqlShown) => void;
  onSwapped: (o: SwapOutcome) => void;
}) {
  const [options, setOptions] = useState<FinderOption[] | null>(null);
  const [usedRule, setUsedRule] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [swapping, setSwapping] = useState<number | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const find = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await postJson<{ options: FinderOption[]; rule: number; sql: { text: string; params: unknown[] } }>("/api/finder", { shiftId: props.shiftId, rule: props.rule });
      setOptions(res.options);
      setUsedRule(res.rule);
      props.onSql({ title: "find a legal swap", text: res.sql.text, params: res.sql.params });
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(false);
    }
  };

  const swap = async (o: FinderOption) => {
    setSwapping(o.worker_id);
    setNotice(null);
    try {
      const res = await postJson<{ outcome: SwapOutcome }>("/api/swap", { shiftId: props.shiftId, takerId: o.worker_id });
      const out = res.outcome;
      if (out.status === "approved") {
        setNotice({ tone: "success", text: `${o.name} now works ${day(props.shiftStart)}, ${clock(props.shiftStart)} to ${clock(props.shiftEnd)}. The schedule below is updated.` });
        setOptions(null);
      } else {
        setNotice({ tone: "error", text: `${out.check?.message ?? "Refused."} Swaps are checked against the saved rule, ${props.savedRule} hours.` });
      }
      if (out.check) {
        props.onSql({
          title: `swap ${out.status}`,
          text: out.check.sql.text,
          params: out.check.sql.params,
          highlight: out.check.worst ? { times: [out.check.worst.prev_shift_end, out.check.worst.next_shift_start].map((t) => `${day(t)} ${clock(t)}`), rest: out.check.worst.rest_hours } : undefined,
        });
      }
      props.onSwapped(out);
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setSwapping(null);
    }
  };

  return (
    <div>
      <Button variant="primary" onClick={find} busy={busy} busyLabel="Searching...">
        {props.title}
      </Button>
      <NoticeLine notice={notice} />
      {options && (
        <div className="mt-4" aria-live="polite">
          {options.length === 0 ? (
            <p className="rounded-lg border border-line-strong bg-surface-2 p-3 text-sm">
              Nobody can take this shift without dropping under {usedRule} hours' rest. Try another night, or talk to your manager.
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {options.length} coworker{options.length === 1 ? "" : "s"} can take {props.giverName}'s shift and keep {usedRule} hours' rest or more, for both of you:
              </p>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {options.map((o) => (
                  <li key={o.worker_id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <CheckIcon className="h-4 w-4 text-legal" />
                        {o.name}
                        <span className="sr-only">: allowed</span>
                      </p>
                      <p className="text-sm text-muted">
                        {o.taker_min_rest === null ? "No shift close by: plenty of rest" : `Shortest rest: ${hours(o.taker_min_rest)}`}
                        {o.giver_min_rest !== null && ` · ${props.giverName}: ${hours(o.giver_min_rest)}`}
                      </p>
                    </div>
                    <Button variant="secondary" onClick={() => swap(o)} busy={swapping === o.worker_id} busyLabel="Checking rest..." disabled={swapping !== null}>
                      Swap
                      <span className="sr-only"> with {o.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
