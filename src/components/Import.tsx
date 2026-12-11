import { useRef, useState } from "react";
import { ApiError, postBytes, postJson } from "../api";
import { clock, day, hours } from "../format";
import type { DeployInfo, GapRow, ProposedRow, SqlShown } from "../types";
import { Button, NoticeLine, type Notice } from "./ui";

const SAMPLES = [
  { key: "clean", label: "Clean photo", alt: "A paper schedule for the week of 28 December 2026, six rows, sharp" },
  { key: "blurry", label: "Blurry photo", alt: "The same paper schedule, too blurred to read" },
  { key: "not-a-schedule", label: "Not a schedule", alt: "A drawing of a coffee cup and a plant on a desk" },
] as const;

const ALLOWED = ["image/png", "image/jpeg", "image/webp"];
const MAX_PICK = 15 * 1024 * 1024;
const MAX_SEND = 3 * 1024 * 1024;

interface ImportResponse {
  result: { kind: string; rows: ProposedRow[]; note: string; sample?: string } | null;
  cached?: boolean;
  capped?: boolean;
  note?: string;
  ai_calls?: number;
}

/** Shrink big photos on the phone before upload: fewer bytes, fewer tokens. Small files go as they are. */
async function shrink(file: File): Promise<Blob> {
  if (file.size <= 1.5 * 1024 * 1024) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp || Math.max(bmp.width, bmp.height) <= 1600) return file;
  }
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("shrink failed"))), "image/jpeg", 0.85));
}

const blankRow = (): ProposedRow => ({ worker: "", date: "2026-12-28", start: "07:00", end: "15:00" });

function rowProblem(r: ProposedRow): string | null {
  if (!r.worker.trim()) return "Add a name.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return "Pick a date.";
  if (!/^\d{2}:\d{2}$/.test(r.start) || !/^\d{2}:\d{2}$/.test(r.end)) return "Add both times.";
  if (r.start === r.end) return "Start and end are the same.";
  return null;
}

export function Import({ deploy, onSql, onSaved }: { deploy: DeployInfo | null; onSql: (s: SqlShown) => void; onSaved: () => void }) {
  const [rows, setRows] = useState<ProposedRow[] | null>(null);
  const [source, setSource] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [violations, setViolations] = useState<GapRow[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handle = (res: ImportResponse, from: string) => {
    setViolations(null);
    if (res.capped || !res.result) {
      setRows(null);
      setNotice({ tone: "info", text: res.note ?? "Today's photo reads are used up. Try a sample, or type the shifts in." });
      return;
    }
    const r = res.result;
    const label = r.sample ? "Sample, answered from cache: 0 AI calls." : res.cached ? "This exact photo was read before, answered from cache: 0 AI calls." : `Read by Netlify AI Gateway: ${res.ai_calls ?? 1} AI call.`;
    setSource(`${from}. ${label}`);
    if (r.kind === "schedule" && r.rows.length) {
      setRows(r.rows.map((x) => ({ ...x })));
      setNotice({ tone: "info", text: `${r.note} Edit anything that's wrong, then press Confirm these shifts.` });
    } else {
      setRows(null);
      setNotice({ tone: "info", text: `${r.note} You can type the shifts in instead.` });
    }
  };

  const trySample = async (key: string, label: string) => {
    setBusy(key);
    setNotice(null);
    try {
      const blob = await (await fetch(`/samples/${key}.jpg`)).blob();
      handle(await postBytes<ImportResponse>("/api/import-photo", blob, "image/jpeg"), label);
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(null);
    }
  };

  const tryFile = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);
    if (!ALLOWED.includes(file.type)) {
      setNotice({ tone: "error", text: "Nox reads PNG, JPEG or WebP photos only. Pick a photo of a paper schedule." });
      return;
    }
    if (file.size === 0) {
      setNotice({ tone: "error", text: "That file is empty. Pick a photo of a paper schedule." });
      return;
    }
    if (file.size > MAX_PICK) {
      setNotice({ tone: "error", text: "That photo is over 15 MB. Take a smaller photo, or crop it to the schedule." });
      return;
    }
    setBusy("file");
    try {
      const blob = await shrink(file);
      if (blob.size > MAX_SEND) {
        setNotice({ tone: "error", text: "That photo is still over 3 MB after shrinking. Crop it to the schedule and try again." });
        return;
      }
      handle(await postBytes<ImportResponse>("/api/import-photo", blob, blob.type || file.type), "Your photo");
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof ApiError ? e.message : "We could not open that photo. Try another one, or type the shifts in." });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const update = (i: number, patch: Partial<ProposedRow>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch, problem: undefined } : r)));

  const confirm = async () => {
    if (!rows) return;
    const bad = rows.findIndex((r) => rowProblem(r));
    if (bad >= 0) {
      setNotice({ tone: "error", text: `Row ${bad + 1}: ${rowProblem(rows[bad])}` });
      return;
    }
    setBusy("confirm");
    setNotice(null);
    try {
      const res = await postJson<{ saved: boolean; violations: GapRow[]; note: string; check: { sql: { text: string; params: unknown[] } } }>("/api/import-confirm", {
        rows: rows.map(({ worker, date, start, end }) => ({ worker, date, start, end })),
      });
      setViolations(res.violations);
      onSql({ title: "rest check on imported shifts", text: res.check.sql.text, params: res.check.sql.params });
      setNotice({
        tone: "success",
        text: `${res.note} ${res.violations.length ? `${res.violations.length} rest problem${res.violations.length === 1 ? "" : "s"} found, listed below.` : "No rest problems found."}`,
      });
      if (res.saved) {
        setRows(null);
        onSaved();
      }
    } catch (e) {
      setNotice({ tone: "error", text: (e as ApiError).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <h3 className="font-semibold">1. Pick a photo</h3>
      <ul className="mt-2 grid grid-cols-3 gap-2 sm:max-w-xl">
        {SAMPLES.map((s) => (
          <li key={s.key}>
            <button
              type="button"
              onClick={() => trySample(s.key, `Sample: ${s.label.toLowerCase()}`)}
              disabled={busy !== null}
              aria-busy={busy === s.key || undefined}
              className="w-full overflow-hidden rounded-xl border border-line-strong bg-surface text-left hover:bg-surface-2 disabled:opacity-60"
            >
              <img src={`/samples/${s.key}.jpg`} alt={s.alt} width={1000} height={760} loading="lazy" className="aspect-[4/3] w-full object-cover" />
              <span className="block px-2 py-2 text-xs font-semibold sm:text-sm">
                {busy === s.key ? "Reading..." : s.label}
                <span className="block font-normal text-muted">Sample, answered from cache</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-line-strong bg-surface px-4 text-sm font-semibold hover:bg-surface-2 focus-within:outline-2 focus-within:outline-focus">
          {busy === "file" ? "Reading your photo..." : "Upload your own photo"}
          <input ref={fileRef} type="file" aria-label="Upload your own photo of a paper schedule" accept="image/png,image/jpeg,image/webp" capture="environment" className="sr-only" onChange={(e) => tryFile(e.target.files?.[0])} disabled={busy !== null} />
        </label>
        <Button
          variant="quiet"
          onClick={() => {
            setRows([blankRow()]);
            setSource("Typed in by you");
            setNotice(null);
            setViolations(null);
          }}
        >
          Type shifts in instead
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">PNG, JPEG or WebP, up to 3 MB after shrinking. 5 new photos an hour per person. A photo you've sent before is answered from cache.</p>
      <NoticeLine notice={notice} />

      {rows && (
        <div className="mt-4">
          <h3 className="font-semibold">2. Check the rows. Nothing is saved yet.</h3>
          <p className="text-sm text-muted">{source}</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1 pr-2 font-medium">Name</th>
                  <th className="py-1 pr-2 font-medium">Date</th>
                  <th className="py-1 pr-2 font-medium">Start</th>
                  <th className="py-1 pr-2 font-medium">End</th>
                  <th className="py-1 font-medium">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = r.problem || rowProblem(r);
                  return (
                    <tr key={i} className={p ? "bg-warn-soft" : ""}>
                      <td className="py-1 pr-2">
                        <input aria-label={`Row ${i + 1} name`} value={r.worker} maxLength={40} onChange={(e) => update(i, { worker: e.target.value })} className="h-11 w-full rounded-lg border border-line-strong bg-surface px-2 text-ink" />
                      </td>
                      <td className="py-1 pr-2">
                        <input aria-label={`Row ${i + 1} date`} type="date" value={r.date} onChange={(e) => update(i, { date: e.target.value })} className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink" />
                      </td>
                      <td className="py-1 pr-2">
                        <input aria-label={`Row ${i + 1} start`} type="time" value={r.start} onChange={(e) => update(i, { start: e.target.value })} className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink" />
                      </td>
                      <td className="py-1 pr-2">
                        <input aria-label={`Row ${i + 1} end`} type="time" value={r.end} onChange={(e) => update(i, { end: e.target.value })} className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-ink" />
                        {p && <span className="mt-1 block text-xs font-semibold text-warn">Needs fixing: {p}</span>}
                      </td>
                      <td className="py-1">
                        <Button variant="quiet" onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`}>
                          Remove
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-muted">An end earlier than the start means the shift runs past midnight. Times are UK time.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => setRows((rs) => [...(rs ?? []), blankRow()])}>Add a row</Button>
            <Button variant="primary" onClick={confirm} busy={busy === "confirm"} disabled={!rows.length}>
              Confirm these shifts
            </Button>
          </div>
          {deploy?.isProduction && (
            <p className="mt-2 text-sm text-muted">On the live site, confirmed shifts are checked inside a real transaction and then rolled back, so the demo schedule stays the same for the next visitor.</p>
          )}
        </div>
      )}

      {violations && violations.length > 0 && (
        <div className="mt-4">
          <h3 className="font-semibold">3. Rest problems in what you confirmed</h3>
          <ul className="mt-2 grid gap-2">
            {violations.map((v, i) => (
              <li key={i} className="rounded-lg border border-refuse bg-refuse-soft p-3 text-sm">
                <strong>{v.worker_name}</strong>:{" "}
                {v.overlap ? (
                  <>
                    two shifts at once on {day(v.next_shift_start)}: <strong className="text-refuse">{hours(Math.abs(v.rest_hours))}</strong> of overlap.
                  </>
                ) : (
                  <>
                    finishes {day(v.prev_shift_end)} {clock(v.prev_shift_end)}, starts {day(v.next_shift_start)} {clock(v.next_shift_start)}:{" "}
                    <strong className="text-refuse">{hours(v.rest_hours)}</strong> rest, rule is {v.rule_hours_used}.
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
