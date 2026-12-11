import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { findHero } from "../netlify/lib/board.js";
import { movesFor, runCheck } from "../netlify/lib/check.js";
import type { PoolLike } from "../netlify/lib/db.js";
import { addShift, addWorker, closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

describe("the hero refusal", () => {
  it("refuses Ana: close 23:00, open 07:00, 8 hours' rest, rule 11", async () => {
    const hero = await findHero(db, 11);
    expect(hero).not.toBeNull();
    expect(hero!.check.allowed).toBe(false);
    expect(hero!.check.message).toBe("No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
  });

  it("flips to allowed when the rule drops to 8", async () => {
    const hero = await findHero(db, 8);
    expect(hero!.check.allowed).toBe(true);
    expect(hero!.check.message).toBe("Allowed. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 8.");
  });
});

describe("rest maths with real timestamps", () => {
  it("counts rest across midnight: close 23:00, open 07:00 next morning is 8 hours", async () => {
    const giver = await addWorker(db, "Giver");
    const taker = await addWorker(db, "Taker");
    const close = await addShift(db, giver, "2027-02-01T15:00:00Z", "2027-02-01T23:00:00Z", "Close");
    await addShift(db, taker, "2027-02-02T07:00:00Z", "2027-02-02T15:00:00Z", "Open");
    const r = await runCheck(db, movesFor(close, giver, taker), 11);
    expect(r.allowed).toBe(false);
    expect(r.worst!.rest_hours).toBe(8);
  });

  it("handles a night shift that itself crosses midnight", async () => {
    const giver = await addWorker(db, "Giver");
    const taker = await addWorker(db, "Taker");
    // Night 23:00 to 07:00, then a Close at 15:00 the same day: 8 hours
    const night = await addShift(db, giver, "2027-02-01T23:00:00Z", "2027-02-02T07:00:00Z", "Night");
    await addShift(db, taker, "2027-02-02T15:00:00Z", "2027-02-02T23:00:00Z", "Close");
    const r = await runCheck(db, movesFor(night, giver, taker), 11);
    expect(r.allowed).toBe(false);
    expect(r.worst!.rest_hours).toBe(8);
    expect(r.worst!.prev_shift_end).toBe("2027-02-02T07:00:00.000Z");
  });

  it("allows exactly 11.0 hours: the rule is 'at least'", async () => {
    const giver = await addWorker(db, "Giver");
    const taker = await addWorker(db, "Taker");
    const close = await addShift(db, giver, "2027-02-01T15:00:00Z", "2027-02-01T23:00:00Z", "Close");
    await addShift(db, taker, "2027-02-02T10:00:00Z", "2027-02-02T18:00:00Z", "Day");
    const r = await runCheck(db, movesFor(close, giver, taker), 11);
    expect(r.worst!.rest_hours).toBe(11);
    expect(r.allowed).toBe(true);
  });

  it("refuses 10.5 hours, one half hour under the rule", async () => {
    const giver = await addWorker(db, "Giver");
    const taker = await addWorker(db, "Taker");
    const close = await addShift(db, giver, "2027-02-01T15:00:00Z", "2027-02-01T23:00:00Z", "Close");
    await addShift(db, taker, "2027-02-02T09:30:00Z", "2027-02-02T17:30:00Z", "Day");
    const r = await runCheck(db, movesFor(close, giver, taker), 11);
    expect(r.allowed).toBe(false);
    expect(r.worst!.rest_hours).toBe(10.5);
  });

  it("refuses overlapping shifts", async () => {
    const giver = await addWorker(db, "Giver");
    const taker = await addWorker(db, "Taker");
    const a = await addShift(db, giver, "2027-02-01T11:00:00Z", "2027-02-01T19:00:00Z", "Mid");
    await addShift(db, taker, "2027-02-01T15:00:00Z", "2027-02-01T23:00:00Z", "Close");
    const r = await runCheck(db, movesFor(a, giver, taker), 11);
    expect(r.allowed).toBe(false);
    expect(r.worst!.overlap).toBe(true);
    expect(r.message).toContain("two shifts at once");
  });

  it("checks both workers in a trade", async () => {
    const ana = await addWorker(db, "A");
    const bo = await addWorker(db, "B");
    // A has a close Monday. B has an open Tuesday and a close Tuesday night is fine for A?
    const aMonClose = await addShift(db, ana, "2027-02-01T15:00:00Z", "2027-02-01T23:00:00Z", "Close");
    const bTueOpen = await addShift(db, bo, "2027-02-02T07:00:00Z", "2027-02-02T15:00:00Z", "Open");
    // A also opens Wednesday 07:00. After the trade A works Tue 07:00 to 15:00: 16h rest before Wed, fine.
    await addShift(db, ana, "2027-02-03T07:00:00Z", "2027-02-03T15:00:00Z", "Open");
    // B also works Monday morning until 11:00. After the trade B closes Monday 23:00 after 4h rest.
    await addShift(db, bo, "2027-02-01T03:00:00Z", "2027-02-01T11:00:00Z", "Early");
    const r = await runCheck(db, movesFor(aMonClose, ana, bo, bTueOpen), 11);
    expect(r.allowed).toBe(false);
    expect(r.worst!.worker_name).toBe("B");
    expect(r.worst!.rest_hours).toBe(4);
    expect(new Set(r.rows.map((x) => x.worker_name))).toEqual(new Set(["A", "B"]));
  });
});
