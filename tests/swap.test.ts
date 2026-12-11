import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { runRace } from "../netlify/lib/board.js";
import type { PoolLike } from "../netlify/lib/db.js";
import { performSwap } from "../netlify/lib/swap.js";
import { addShift, addWorker, closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

describe("one transaction per swap", () => {
  it("applies a legal swap, bumps the version and records nothing as refused", async () => {
    const a = await addWorker(db, "A");
    const b = await addWorker(db, "B");
    const s = await addShift(db, a, "2027-03-01T07:00:00Z", "2027-03-01T15:00:00Z");
    const out = await performSwap(db, { shiftAId: s, takerId: b, source: "live" });
    expect(out.status).toBe("approved");
    const { rows } = await db.query<any>("SELECT worker_id, version FROM shifts WHERE id = $1", [s]);
    expect(rows[0]).toEqual({ worker_id: b, version: 2 });
    const ref = await db.query<any>("SELECT count(*)::int AS n FROM refusals WHERE source = 'live'");
    expect(ref.rows[0].n).toBe(0);
  });

  it("refuses the hero swap and stores the SQL and its parameters", async () => {
    const hero = await db.query<any>("SELECT id, worker_id FROM shifts WHERE demo_tag = 'hero'");
    const ana = await db.query<any>("SELECT id FROM workers WHERE name = 'Ana'");
    const out = await performSwap(db, { shiftAId: hero.rows[0].id, takerId: ana.rows[0].id, source: "live" });
    expect(out.status).toBe("refused");
    const { rows } = await db.query<any>("SELECT * FROM refusals WHERE source = 'live'");
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].rest_hours)).toBe(8);
    expect(rows[0].sql_text).toContain("nox_check_swap($1::jsonb, $2::numeric)");
    expect(rows[0].sql_params[1]).toBe(11);
    // the shift did not move
    const still = await db.query<any>("SELECT worker_id FROM shifts WHERE id = $1", [hero.rows[0].id]);
    expect(still.rows[0].worker_id).toBe(hero.rows[0].worker_id);
  });

  it("two concurrent swaps, each legal alone: exactly one commits and the other is refused", async () => {
    const rae = await addWorker(db, "Rae2");
    const sol = await addWorker(db, "Sol2");
    const tam = await addWorker(db, "Tam2");
    const close = await addShift(db, rae, "2027-03-01T15:00:00Z", "2027-03-01T23:00:00Z", "Close");
    const open = await addShift(db, sol, "2027-03-02T07:00:00Z", "2027-03-02T15:00:00Z", "Open");
    const results = await Promise.all([
      performSwap(db, { shiftAId: close, takerId: tam, source: "simulation", holdMs: 300 }),
      performSwap(db, { shiftAId: open, takerId: tam, source: "simulation", holdMs: 300 }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual(["approved", "refused"]);
    const loser = results.find((r) => r.status === "refused")!;
    expect(loser.lock_wait_ms).toBeGreaterThanOrEqual(200);
    expect(loser.check!.worst!.rest_hours).toBe(8);
    const tamShifts = await db.query<any>("SELECT count(*)::int AS n FROM shifts WHERE worker_id = $1", [tam]);
    expect(tamShifts.rows[0].n).toBe(1);
  });

  it("does not deadlock when two swaps lock the same workers in opposite directions", async () => {
    const a = await addWorker(db, "P");
    const b = await addWorker(db, "Q");
    const sa = await addShift(db, a, "2027-04-01T07:00:00Z", "2027-04-01T15:00:00Z");
    const sb = await addShift(db, b, "2027-04-05T07:00:00Z", "2027-04-05T15:00:00Z");
    const results = await Promise.all([
      performSwap(db, { shiftAId: sa, takerId: b, source: "live", holdMs: 100 }),
      performSwap(db, { shiftAId: sb, takerId: a, source: "live", holdMs: 100 }),
    ]);
    expect(results.every((r) => r.status === "approved")).toBe(true);
  });

  it("the race demo refuses the second request and leaves no trace when records are not kept", async () => {
    const before = await db.query<any>("SELECT id, worker_id, version FROM shifts WHERE NOT is_simulation ORDER BY id");
    const race = await runRace(db, { keepRecords: false, holdMs: 300 });
    expect(race.ran).toBe(true);
    expect(race.requests.map((r) => r.status).sort()).toEqual(["approved", "refused"]);
    const after = await db.query<any>("SELECT id, worker_id, version FROM shifts WHERE NOT is_simulation ORDER BY id");
    expect(after.rows).toEqual(before.rows);
    const sim = await db.query<any>("SELECT count(*)::int AS n FROM swap_requests WHERE is_simulation");
    expect(sim.rows[0].n).toBe(0);
    // and it can run again straight away
    const again = await runRace(db, { keepRecords: true, holdMs: 200 });
    expect(again.requests.map((r) => r.status).sort()).toEqual(["approved", "refused"]);
  });
});
