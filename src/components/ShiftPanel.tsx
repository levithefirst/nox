import { useEffect, useMemo, useState } from "react";
import { ApiError, postJson } from "../api";
import { clock, day, dayKey, hours } from "../format";
import type { CheckResult, DeployInfo, PlainCheck, Shift, SqlShown, SwapOutcome, Worker } from "../types";
import { Finder } from "./Finder";
import type { Cell } from "./Heatmap";
import { Button, NoticeLine, StatusPill, type Notice } from "./ui";

export function ShiftPanel(props: {
  cell: Cell;
  shifts: Shift[];
  workers: Worker[];
  rule: number;
  savedRule: number;
  deploy: DeployInfo | null;
  onSql: (s: SqlShown) => void;
  onChanged: (highlightShiftId?: number) => void;
  onClose: () => void;
}) {
  const { cell } = props;
  if (cell.shifts.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface-2 p-4">
        <p className="font-semibold">
          {cell.worker.name} is off on {day(cell.dayIso)}.
        </p>
        <p className="text-sm text-muted">Pick a numbered cell to see that shift and try a swap.</p>
        <Button className="mt-2" onClick={props.onClose}>
          Close
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      {cell.shifts.map((s) => (
        <ShiftCard key={s.id} shift={s} {...props} />
      ))}
    </div>
  );
}

function ShiftCard(props: {
  shift: Shift;
  cell: Cell;
  shifts: Shift[];
  workers: Worker[];
  rule: number;
  savedRule: number;
  deploy: DeployInfo | null;
  onSql: (s: SqlShown) => void;
  onChanged: (highlightShiftId?: number) => void;
  onClose: () => void;
}) {
  const s = props.shift;
  const owner = props.workers.find((w) => w.id === s.worker_id);
  const [takerId, setTakerId] = useState<number | "">("");
  const [tradeId, setTradeId] = useState<number | "">("");
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [plain, setPlain] = useState<PlainCheck | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [startT, setStartT] = useState(clock(s.starts_at));
  const [endT, setEndT] = useState(clock(s.ends_at));
  const canEdit = !props.deploy?.isProduction;

  useEffect(() => {
    setCheck(null);
    setPlain(null);
    setNotice(null);
    setStartT(clock(s.starts_at));
    setEndT(clock(s.ends_at));
  }, [s.id, s.starts_at, s.ends_at]);

  const mine = props.shifts.filter((x) => x.worker_id === s.worker_id).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const next = mine.find((x) => x.starts_at > s.starts_at);
  const restAfter = next ? Math.round(((new Date(next.starts_at).getTime() - new Date(s.ends_at).getTime()) / 36e5) * 100) / 100 : null;

  const tradeOptions = useMemo(() => {
    if (takerId === "") return [];
    const t0 = new Date(s.starts_at).getTime();
    return props.shifts
      .filter((x) => x.worker_id === takerId && Math.abs(new Date(x.starts_at).getTime() - t0) <= 3 * 864e5)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  }, [takerId, props.shifts, s.starts_at]);

  const sqlFor = (title: string, c: CheckResult): SqlShown => ({
    title,
    text: c.sql.text,
    params: c.sql.params,
    highlight: c.worst ? { times: [c.worst.prev_shift_end, c.worst.next_shift_start].map((t) => `${day(t)} ${clock(t)}`), rest: c.worst.rest_hours } : undefined,
  });

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(null);
    }
  };

  const doCheck = () =>
    run("check", async () => {
      const res = await postJson<{ check: CheckResult; plain: PlainCheck }>("/api/check", { shiftId: s.id, takerId, shiftBId: tradeId || null, rule: props.rule });
      setCheck(res.check);
      setPlain(res.plain);
      props.onSql(sqlFor("what-if check (nothing written)", res.check));
    });

  const doSwap = () =>
    run("swap", async () => {
      const res = await postJson<{ outcome: SwapOutcome }>("/api/swap", { shiftId: s.id, takerId, shiftBId: tradeId || null });
      const out = res.outcome;
      if (out.check) {
        setCheck(out.check);
        props.onSql(sqlFor(`swap ${out.status}`, out.check));
      }
      setNotice(
        out.status === "approved"
          ? { tone: "success", text: `${out.taker?.name} now works this shift. Saved in one transaction.` }
          : { tone: "error", text: `${out.check?.message ?? "Refused."} The refusal is saved with its SQL below.` },
      );
      props.onChanged(out.status === "approved" ? s.id : undefined);
    });

  const doDelete = () =>
    run("delete", async () => {
      await postJson("/api/shift", { id: s.id, action: "delete" });
      props.onChanged();
      props.onClose();
    });

  const doEdit = () =>
    run("edit", async () => {
      const d = dayKey(s.starts_at);
      await postJson("/api/shift", { id: s.id, action: "update", starts_at: `${d}T${startT}:00Z`, ends_at: `${d}T${endT}:00Z` });
      setNotice({ tone: "success", text: "Shift times saved. The heatmap is updated." });
      props.onChanged(s.id);
    });

  const coworkers = props.workers.filter((w) => w.id !== s.worker_id);
  return (
    <article className="rounded-xl border border-line-strong bg-surface p-4" aria-labelledby={`shift-${s.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`shift-${s.id}`} className="text-lg font-bold">
            {owner?.name}: {s.label}, {day(s.starts_at)}, {clock(s.starts_at)} to {clock(s.ends_at)}
          </h3>
          <p className="text-sm text-muted">
            Rest before: {s.rest_before === null ? "first shift in view" : hours(s.rest_before)} · Rest after: {restAfter === null ? "last shift in view" : hours(restAfter)}
          </p>
        </div>
        <Button variant="quiet" onClick={props.onClose}>
          Close
        </Button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="font-semibold">Find a legal cover</h4>
          <div className="mt-2">
            <Finder
              shiftId={s.id}
              giverName={owner?.name ?? "them"}
              shiftStart={s.starts_at}
              shiftEnd={s.ends_at}
              rule={props.rule}
              savedRule={props.savedRule}
              title="Who can take this shift?"
              onSql={props.onSql}
              onSwapped={(o) => props.onChanged(o.status === "approved" ? s.id : undefined)}
            />
          </div>
        </div>
        <div>
          <h4 className="font-semibold">Or try any swap</h4>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Give it to</span>
              <select
                value={takerId}
                onChange={(e) => {
                  setTakerId(e.target.value ? Number(e.target.value) : "");
                  setTradeId("");
                  setCheck(null);
    setPlain(null);
                }}
                className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink"
              >
                <option value="">Pick a coworker</option>
                {coworkers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">In exchange for (optional)</span>
              <select
                value={tradeId}
                disabled={takerId === ""}
                onChange={(e) => {
                  setTradeId(e.target.value ? Number(e.target.value) : "");
                  setCheck(null);
    setPlain(null);
                }}
                className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink disabled:opacity-60"
              >
                <option value="">Nothing: they cover it</option>
                {tradeOptions.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}, {day(x.starts_at)} {clock(x.starts_at)} to {clock(x.ends_at)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={doCheck} disabled={takerId === ""} busy={busy === "check"} busyLabel="Checking rest...">
              Check at {props.rule} h
            </Button>
            <Button variant="primary" onClick={doSwap} disabled={takerId === ""} busy={busy === "swap"} busyLabel="Checking rest...">
              Make this swap
            </Button>
          </div>
          {check && (
            <div className={`mt-3 rounded-lg border p-3 ${check.allowed ? "border-legal bg-legal-soft" : "border-refuse bg-refuse-soft"}`}>
              <StatusPill allowed={check.allowed} />
              <p className="mt-2 text-[15px] font-semibold">{check.message}</p>
              {plain && (
                <p className="mt-1 text-sm text-muted">
                  A plain swap app (overlap check only, same database): {plain.allowed ? "it would approve this swap." : "it would refuse it too: two shifts at once."}
                </p>
              )}
            </div>
          )}
          <NoticeLine notice={notice} />
        </div>
      </div>

      <div className="mt-4 border-t border-line pt-4">
        <h4 className="font-semibold">Edit this shift</h4>
        {canEdit ? (
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Start</span>
              <input type="time" value={startT} onChange={(e) => setStartT(e.target.value)} className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink" />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">End (earlier than start means next day)</span>
              <input type="time" value={endT} onChange={(e) => setEndT(e.target.value)} className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink" />
            </label>
            <Button onClick={doEdit} busy={busy === "edit"}>
              Save times
            </Button>
            <Button variant="danger" onClick={doDelete} busy={busy === "delete"}>
              Delete shift
            </Button>
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted">Editing and deleting shifts works in the sandbox, so the live schedule stays put. Use "Try to break it" at the top.</p>
        )}
      </div>
    </article>
  );
}
