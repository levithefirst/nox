import { afterAll, beforeEach, describe, expect, it } from "vitest";
import board from "../netlify/functions/board.js";
import check from "../netlify/functions/check.js";
import { findLegalSwaps, topLegalSwap } from "../netlify/lib/board.js";
import type { PoolLike } from "../netlify/lib/db.js";
import { addShift, addWorker, closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

async function heroShift() {
  const { rows } = await db.query<any>("SELECT id, worker_id FROM shifts WHERE demo_tag = 'hero'");
  return rows[0] as { id: number; worker_id: number };
}

describe("hero.topLegal: the next best legal swap inside GET /api/board", () => {
  it("is the first row of the legal swap finder, folded into the same response", async () => {
    const res = await board(new Request("http://localhost/api/board"), { deploy: { context: "production" } });
    const b: any = await res.json();
    expect(b.hero.check.allowed).toBe(false);
    const top = b.hero.topLegal;
    expect(top).not.toBeNull();
    const finder = await findLegalSwaps(db, b.hero.shift_id, 11);
    expect(top).toEqual({
      shiftId: b.hero.shift_id,
      workerId: finder.options[0].worker_id,
      workerName: finder.options[0].name,
      shortestRestHours: finder.options[0].taker_min_rest,
      rule: 11,
    });
    // It never suggests the giver or the refused taker.
    expect(top.workerId).not.toBe(b.hero.giver.id);
    expect(top.workerId).not.toBe(b.hero.taker.id);
  });

  it("really is legal: the rest check allows that swap at the saved rule", async () => {
    const h = await heroShift();
    const top = await topLegalSwap(db, h.id, 11);
    expect(top).not.toBeNull();
    const res = await check(
      new Request("http://localhost/api/check", { method: "POST", body: JSON.stringify({ shiftId: h.id, takerId: top!.workerId, rule: 11 }) }),
      {},
    );
    const body: any = await res.json();
    expect(body.check.allowed).toBe(true);
    expect(body.topLegal).toBeUndefined();
  });

  it("comes back from /api/check only when asked, at the rule you asked for", async () => {
    const h = await heroShift();
    const ana = await db.query<any>("SELECT id FROM workers WHERE name = 'Ana' AND is_seeded");
    const res = await check(
      new Request("http://localhost/api/check", {
        method: "POST",
        body: JSON.stringify({ shiftId: h.id, takerId: ana.rows[0].id, rule: 8, topLegal: true }),
      }),
      {},
    );
    const body: any = await res.json();
    expect(body.check.allowed).toBe(true);
    expect(body.check.message.startsWith("Allowed.")).toBe(true);
    expect(body.topLegal.rule).toBe(8);
    expect(body.topLegal.shiftId).toBe(h.id);
  });

  it("is null when nobody can take the shift legally", async () => {
    const a = await addWorker(db, "Uma");
    const b = await addWorker(db, "Vic");
    const s = await addShift(db, a, "2027-04-01T15:00:00Z", "2027-04-01T23:00:00Z", "Close");
    await addShift(db, b, "2027-04-02T05:00:00Z", "2027-04-02T13:00:00Z", "Open");
    await db.query("UPDATE workers SET is_simulation = true WHERE id NOT IN ($1, $2)", [a, b]);
    expect(await topLegalSwap(db, s, 11)).toBeNull();
  });
});
