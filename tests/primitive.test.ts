import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PoolLike } from "../netlify/lib/db.js";
import board from "../netlify/functions/board.js";
import check from "../netlify/functions/check.js";
import { cacheGet } from "../netlify/lib/ai.js";
import { runPlainCheck } from "../netlify/lib/plain.js";
import { addShift, addWorker, closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

describe("plain swap app comparison (overlap only, computed in SQL)", () => {
  it("approves the hero swap that Nox refuses", async () => {
    const res = await board(new Request("http://localhost/api/board"), { deploy: { context: "production" } });
    const b: any = await res.json();
    expect(b.hero.check.allowed).toBe(false);
    expect(b.hero.plain.allowed).toBe(true);
    expect(b.hero.plain.sql.text).toContain("a.starts_at < b.ends_at");
  });

  it("refuses when the taker would be on two shifts at once", async () => {
    const a = await addWorker(db, "Pia");
    const c = await addWorker(db, "Quin");
    const s1 = await addShift(db, a, "2026-12-20T09:00:00Z", "2026-12-20T17:00:00Z");
    await addShift(db, c, "2026-12-20T12:00:00Z", "2026-12-20T20:00:00Z");
    const plain = await runPlainCheck(db, [{ shift_id: s1, to_worker: c }]);
    expect(plain.allowed).toBe(false);
    expect(plain.clashes).toBe(1);
  });

  it("/api/check returns both answers", async () => {
    const hero = await db.query<any>("SELECT s.id FROM shifts s WHERE s.demo_tag = 'hero'");
    const ana = await db.query<any>("SELECT id FROM workers WHERE name = 'Ana' AND is_seeded");
    const res = await check(
      new Request("http://localhost/api/check", { method: "POST", body: JSON.stringify({ shiftId: hero.rows[0].id, takerId: ana.rows[0].id, rule: 11 }) }),
      {},
    );
    const body: any = await res.json();
    expect(body.check.allowed).toBe(false);
    expect(body.plain.allowed).toBe(true);
  });
});

describe("Netlify at work counts", () => {
  it("come back in the same /api/board response, and cache reads count as hits", async () => {
    const one = await db.query<any>("SELECT input_sha256 FROM ai_cache LIMIT 1");
    await cacheGet(db, one.rows[0].input_sha256);
    const res = await board(new Request("http://localhost/api/board"), { deploy: { context: "deploy-preview", branch: "sandbox-preview" } });
    const b: any = await res.json();
    expect(b.primitive.swaps_checked).toBe(40);
    expect(b.primitive.refusals_total).toBe(14);
    expect(b.primitive.ai_live_calls).toBe(0);
    expect(b.primitive.ai_cache_hits).toBe(1);
    expect(b.primitive.ai_cached_answers).toBe(3);
    expect(b.deploy.branch).toBe("sandbox-preview");
  });
});
