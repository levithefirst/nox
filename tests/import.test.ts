import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseModelOutput, rowToTimes, sniffImage, validateRow } from "../netlify/lib/ai.js";
import type { PoolLike } from "../netlify/lib/db.js";
import importConfirm from "../netlify/functions/import-confirm.js";
import importPhoto from "../netlify/functions/import-photo.js";
import { closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  process.env.NOX_AI_DAILY_CAP = "40";
});
afterAll(closePool);

const ctx = (context = "dev", ip = "203.0.113.7") => ({ deploy: { context }, ip });
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/import-photo", { method: "POST", body, headers });
const sample = (name: string) => readFileSync(`public/samples/${name}.jpg`);

describe("photo import guardrails", () => {
  it("answers the clean sample from cache with 0 AI calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await importPhoto(post(sample("clean")), ctx());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.cached).toBe(true);
    expect(body.ai_calls).toBe(0);
    expect(body.result.sample).toBe("clean");
    expect(body.result.rows).toHaveLength(6);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("says plainly when the sample is blurry", async () => {
    const body = await (await importPhoto(post(sample("blurry")), ctx())).json();
    expect(body.result.kind).toBe("blurry");
    expect(body.result.rows).toHaveLength(0);
  });

  it("says plainly when the photo is not a schedule", async () => {
    const body = await (await importPhoto(post(sample("not-a-schedule")), ctx())).json();
    expect(body.result.kind).toBe("not_schedule");
  });

  it("rejects an oversized file before any AI call", async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 10);
    big.set([0xff, 0xd8, 0xff]);
    const res = await importPhoto(post(big), ctx());
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/over 3 MB/);
  });

  it("rejects the wrong file type by magic bytes, even if it claims to be a PNG", async () => {
    const res = await importPhoto(post(new TextEncoder().encode("%PDF-1.7 not an image"), { "content-type": "image/png" }), ctx());
    expect(res.status).toBe(415);
  });

  it("rejects an empty file", async () => {
    const res = await importPhoto(post(new Uint8Array(0)), ctx());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/empty/);
  });

  it("limits each IP to 5 AI calls an hour", async () => {
    process.env.OPENAI_API_KEY = "test";
    process.env.OPENAI_BASE_URL = "http://gateway.invalid";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"kind":"not_schedule","rows":[]}' } }] })),
    );
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const img = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, i]);
      statuses.push((await importPhoto(post(img), ctx("dev", "198.51.100.1"))).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    // the same photo again is a cache hit: no new call, no limit hit
    const again = await importPhoto(post(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), ctx("dev", "198.51.100.1"));
    expect((await again.json()).cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    fetchSpy.mockRestore();
  });

  it("stops at the daily circuit breaker and points to the samples", async () => {
    process.env.OPENAI_API_KEY = "test";
    process.env.OPENAI_BASE_URL = "http://gateway.invalid";
    process.env.NOX_AI_DAILY_CAP = "1";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"kind":"blurry","rows":[]}' } }] })),
    );
    const first = await (await importPhoto(post(new Uint8Array([0xff, 0xd8, 0xff, 1])), ctx("dev", "a"))).json();
    const second = await (await importPhoto(post(new Uint8Array([0xff, 0xd8, 0xff, 2])), ctx("dev", "b"))).json();
    expect(first.ai_calls).toBe(1);
    expect(second.capped).toBe(true);
    expect(second.note).toMatch(/sample/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it("explains when the gateway is not available locally", async () => {
    const res = await importPhoto(post(new Uint8Array([0xff, 0xd8, 0xff, 9])), ctx());
    expect(res.status).toBe(503);
  });
});

describe("model output is never trusted", () => {
  it("sniffs png, jpeg and webp", () => {
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("GIF89a......"))).toBeNull();
  });

  it("flags bad rows and drops junk", () => {
    const r = parseModelOutput('{"kind":"schedule","rows":[{"worker":"Ana","date":"2026-12-28","start":"7:00","end":"15:00"},{"worker":"","date":"x","start":"1","end":"2"},"junk"]}');
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toEqual({ worker: "Ana", date: "2026-12-28", start: "07:00", end: "15:00" });
    expect(r.rows[1].problem).toBeTruthy();
    expect(parseModelOutput("not json").kind).toBe("not_schedule");
    expect(validateRow({ worker: "A", date: "2026-02-30", start: "07:00", end: "15:00" }).problem).toMatch(/date/);
  });

  it("turns 23:00 to 07:00 into a shift that ends the next morning", () => {
    expect(rowToTimes({ worker: "O", date: "2026-12-31", start: "23:00", end: "07:00" })).toEqual({
      starts_at: "2026-12-31T23:00:00.000Z",
      ends_at: "2027-01-01T07:00:00.000Z",
    });
  });
});

describe("confirm step", () => {
  const rows = [
    { worker: "Maya", date: "2026-12-28", start: "15:00", end: "23:00" },
    { worker: "Maya", date: "2026-12-29", start: "07:00", end: "15:00" },
  ];
  const req = (body: unknown) => new Request("http://localhost/api/import-confirm", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

  it("saves confirmed rows in the sandbox and runs the rest check on them", async () => {
    const res = await importConfirm(req({ rows }), ctx("deploy-preview"));
    const body = await res.json();
    expect(body.saved).toBe(true);
    expect(body.violations).toHaveLength(1);
    expect(body.violations[0].rest_hours).toBe(8);
    const n = await db.query<any>("SELECT count(*)::int AS n FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE w.name = 'Maya'");
    expect(n.rows[0].n).toBe(2);
  });

  it("checks but rolls back on production", async () => {
    const body = await (await importConfirm(req({ rows }), ctx("production"))).json();
    expect(body.saved).toBe(false);
    expect(body.violations).toHaveLength(1);
    const n = await db.query<any>("SELECT count(*)::int AS n FROM workers WHERE name = 'Maya'");
    expect(n.rows[0].n).toBe(0);
  });

  it("refuses rows a person has not fixed", async () => {
    const res = await importConfirm(req({ rows: [{ worker: "", date: "2026-12-28", start: "07:00", end: "15:00" }] }), ctx());
    expect(res.status).toBe(400);
  });
});
