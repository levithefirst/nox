import { createHash } from "node:crypto";
import type { Queryable } from "./db.js";

export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const MAX_ROWS = 60;
export const DEFAULT_MODEL = "gpt-4o-mini";
export const PER_IP_PER_HOUR = 5;

export type ImageKind = "image/png" | "image/jpeg" | "image/webp";

export interface ProposedRow {
  worker: string;
  date: string;
  start: string;
  end: string;
  problem?: string;
}

export interface ImportResult {
  kind: "schedule" | "blurry" | "not_schedule" | "empty";
  rows: ProposedRow[];
  note: string;
  sample?: string;
}

/** Check the first bytes, not the declared type. */
export function sniffImage(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  return null;
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function validDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function normTime(v: unknown): string {
  const s = String(v ?? "").trim();
  const m = /^(\d{1,2})[:.h]?(\d{2})?$/.exec(s);
  if (!m) return s;
  return `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`;
}

/** Validate one row. Returns the cleaned row, with `problem` set when a person needs to fix it. */
export function validateRow(raw: any): ProposedRow {
  const row: ProposedRow = {
    worker: String(raw?.worker ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
    date: String(raw?.date ?? "").trim(),
    start: normTime(raw?.start),
    end: normTime(raw?.end),
  };
  if (!row.worker) row.problem = "Add a name.";
  else if (!validDate(row.date)) row.problem = "Use a date like 2026-12-28.";
  else if (!TIME_RE.test(row.start) || !TIME_RE.test(row.end)) row.problem = "Use times like 07:00.";
  else if (row.start === row.end) row.problem = "Start and end are the same.";
  return row;
}

/** Turn a row into real timestamps. An end before the start means the shift crosses midnight. */
export function rowToTimes(row: ProposedRow): { starts_at: string; ends_at: string } {
  const starts = new Date(`${row.date}T${row.start}:00Z`);
  const ends = new Date(`${row.date}T${row.end}:00Z`);
  if (ends <= starts) ends.setUTCDate(ends.getUTCDate() + 1);
  return { starts_at: starts.toISOString(), ends_at: ends.toISOString() };
}

/** Parse what the model said. Never trust it: anything off-shape is dropped or flagged. */
export function parseModelOutput(text: string): ImportResult {
  let data: any;
  try {
    const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
    data = JSON.parse(trimmed);
  } catch {
    return { kind: "not_schedule", rows: [], note: "We could not read a schedule from this photo. Type the shifts in instead." };
  }
  const kind = ["schedule", "blurry", "not_schedule"].includes(data?.kind) ? data.kind : "schedule";
  const rawRows = Array.isArray(data?.rows) ? data.rows.slice(0, MAX_ROWS) : [];
  const rows = rawRows.filter((r: any) => r && typeof r === "object").map(validateRow);
  const note = typeof data?.note === "string" ? data.note.slice(0, 240) : "";
  if (kind === "blurry") return { kind, rows: [], note: note || "The photo is too blurry to read. Try a sharper photo, or type the shifts in." };
  if (kind === "not_schedule") return { kind, rows: [], note: note || "This does not look like a schedule. Try another photo, or type the shifts in." };
  if (!rows.length) return { kind: "empty", rows: [], note: "We found no shifts in this photo. Type them in instead." };
  return { kind: "schedule", rows, note: note || "Check every row before you confirm. Nothing is saved yet." };
}

export const SYSTEM_PROMPT = `You read photos of paper work schedules for a shift swap app.
Reply with one JSON object and nothing else:
{"kind": "schedule" | "blurry" | "not_schedule", "rows": [{"worker": "Name", "date": "YYYY-MM-DD", "start": "HH:MM", "end": "HH:MM"}], "note": "one short sentence"}
Rules:
- Use 24-hour times. If a shift ends after midnight, keep the real end time (for example 23:00 to 07:00).
- If the year is not written, the schedule is for December 2026 or January 2027.
- If you cannot read the times with confidence, use kind "blurry" and no rows.
- If the photo is not a work schedule, use kind "not_schedule" and no rows.
- Never invent names or shifts you cannot see.`;

/** Netlify AI Gateway injects OPENAI_API_KEY and OPENAI_BASE_URL into functions. Nothing else is needed. */
export function gatewayAvailable(): boolean {
  return Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL);
}

function gatewayEndpoint(): { url: string; key: string } {
  const key = process.env.OPENAI_API_KEY;
  const base = process.env.OPENAI_BASE_URL;
  if (!key || !base) throw new GatewayUnavailable();
  const trimmed = base.replace(/\/$/, "");
  return { url: `${trimmed}${/\/v1$/.test(trimmed) ? "" : "/v1"}/chat/completions`, key };
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** A text-only JSON chat call through the AI Gateway. Used by The Leash. */
export async function gatewayChat(messages: ChatMessage[], model: string): Promise<string> {
  const { url, key } = gatewayEndpoint();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 800, response_format: { type: "json_object" }, messages }),
  });
  if (!res.ok) throw new Error(`gateway status ${res.status}`);
  const body: any = await res.json();
  return String(body?.choices?.[0]?.message?.content ?? "");
}

export async function callGateway(bytes: Uint8Array, mime: ImageKind, model: string): Promise<string> {
  const { url, key } = gatewayEndpoint();
  const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 800,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "Read this schedule photo." },
            { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
          ],
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`gateway status ${res.status}`);
  const body: any = await res.json();
  return String(body?.choices?.[0]?.message?.content ?? "");
}

export class GatewayUnavailable extends Error {
  constructor() {
    super("AI Gateway variables are not set here");
  }
}

export async function cacheGet(db: Queryable, hash: string): Promise<ImportResult | null> {
  // Reading a cached answer also counts the hit, in the same statement.
  const { rows } = await db.query<any>("UPDATE ai_cache SET hits = hits + 1 WHERE input_sha256 = $1 RETURNING result", [hash]);
  return rows[0]?.result ?? null;
}

export async function cachePut(db: Queryable, hash: string, model: string, result: ImportResult) {
  await db.query(
    "INSERT INTO ai_cache (input_sha256, model, result) VALUES ($1, $2, $3) ON CONFLICT (input_sha256) DO NOTHING",
    [hash, model, JSON.stringify(result)],
  );
}

/** Global daily circuit breaker. Returns true and counts the call if we are under the cap. */
export async function takeDailyBudget(db: Queryable, cap: number): Promise<boolean> {
  if (cap <= 0) return false;
  const { rows } = await db.query<any>(
    `INSERT INTO ai_usage (day, calls) VALUES (current_date, 1)
     ON CONFLICT (day) DO UPDATE SET calls = ai_usage.calls + 1
     WHERE ai_usage.calls < $1
     RETURNING calls`,
    [cap],
  );
  return rows.length > 0;
}

export function dailyCap(): number {
  const n = Number(process.env.NOX_AI_DAILY_CAP ?? "40");
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 40;
}
