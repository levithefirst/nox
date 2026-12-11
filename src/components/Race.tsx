import { useState } from "react";
import { ApiError, postJson } from "../api";
import { clock, day } from "../format";
import type { SqlShown, SwapOutcome } from "../types";
import { Button, NoticeLine, StatusPill, type Notice } from "./ui";

interface RaceResponse {
  race: { ran: boolean; note: string; requests: SwapOutcome[]; cleaned_up: boolean };
}

export function Race({ onSql, onDone }: { onSql: (s: SqlShown) => void; onDone: () => void }) {
  const [res, setRes] = useState<RaceResponse["race"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const run = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await postJson<RaceResponse>("/api/race");
      setRes(r.race);
      if (!r.race.ran) setNotice({ tone: "info", text: r.race.note });
      onDone();
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(false);
    }
  };

  const ordered = res ? [...res.requests].sort((a) => (a.status === "approved" ? -1 : 1)) : [];
  return (
    <div>
      <p className="max-w-3xl text-[15px] text-muted">
        Rae wants to give away her Monday close. Sol wants to give away her Tuesday open. Both ask Tam, at the same moment. Each swap is fine alone. Together Tam would close at 23:00 and open at
        07:00. Two requests, two database connections, fired together. Rae, Sol and Tam are demo-only workers, so the 12-person schedule is never touched.
      </p>
      <Button className="mt-3" variant="primary" onClick={run} busy={busy}>
        Simulate Race Condition
      </Button>
      <NoticeLine notice={notice} />
      {res?.ran && (
        <div className="mt-4">
          <div className="grid gap-3 md:grid-cols-2">
            {ordered.map((r, i) => (
              <article key={i} className={`rounded-xl border-2 p-3 ${r.status === "approved" ? "border-legal" : r.status === "refused" ? "border-refuse" : "border-line-strong"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold">{i === 0 ? "Got the lock first" : "Got the lock second"}</h3>
                  {r.status === "error" ? <span className="text-sm font-semibold">Error</span> : <StatusPill allowed={r.status === "approved"} />}
                </div>
                <p className="mt-1 text-sm font-medium">{r.label}</p>
                {r.shift && (
                  <p className="text-sm text-muted">
                    {r.shift.label}, {day(r.shift.starts_at)}, {clock(r.shift.starts_at)} to {clock(r.shift.ends_at)}
                  </p>
                )}
                <p className="mt-2 text-sm font-semibold">
                  {r.status === "approved"
                    ? `Committed. Waited ${r.lock_wait_ms} ms for the lock.`
                    : r.status === "refused"
                      ? `Waited ${r.lock_wait_ms} ms for the lock, re-checked the new schedule, refused.`
                      : r.error}
                </p>
                {r.status === "refused" && r.check && <p className="mt-1 text-sm">{r.check.message}</p>}
                <ol className="mt-3 space-y-1 border-l-2 border-line pl-3 font-mono text-xs">
                  {r.steps.map((s, j) => (
                    <li key={j}>
                      <span className="text-muted tabular">{String(s.at_ms).padStart(4, " ")} ms</span> {s.what}
                    </li>
                  ))}
                </ol>
                {r.check && (
                  <Button
                    className="mt-3"
                    onClick={() =>
                      onSql({
                        title: `race: ${r.status}`,
                        text: r.check!.sql.text,
                        params: r.check!.sql.params,
                        highlight: r.check!.worst
                          ? { times: [r.check!.worst.prev_shift_end, r.check!.worst.next_shift_start].map((t) => `${day(t)} ${clock(t)}`), rest: r.check!.worst.rest_hours }
                          : undefined,
                      })
                    }
                  >
                    Show this request's SQL
                  </Button>
                )}
              </article>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted">
            How: each swap runs in one transaction and takes a lock on both workers, lowest id first. The second request blocks on Tam's lock until the first commits, then re-reads the
            schedule and runs the rest check again. The request that gets the lock first holds it for 600 ms on purpose so you can see the other one wait. {res.note}
          </p>
        </div>
      )}
    </div>
  );
}
