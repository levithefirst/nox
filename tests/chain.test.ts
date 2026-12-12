import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PoolLike } from "../netlify/lib/db.js";
import chainFn from "../netlify/functions/chain.js";
import reset from "../netlify/functions/reset.js";
import board from "../netlify/functions/board.js";
import { applyChain, CHAIN_SQL, chainTargetId, findChain } from "../netlify/lib/chain.js";
import { runCheck } from "../netlify/lib/check.js";
import { addShift, addWorker, closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

const post = (body: unknown) =>
  new Request("http://localhost/api/chain", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

async function owners(ids: number[]) {
  const { rows } = await db.query<any>("SELECT s.id, w.name, s.version FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE s.id = ANY($1::int[]) ORDER BY s.id", [ids]);
  return rows;
}

async function snapshot() {
  const { rows } = await db.query<any>("SELECT md5(string_agg(id || ':' || worker_id || ':' || version, ',' ORDER BY id)) AS h FROM shifts");
  return rows[0].h as string;
}

describe("chain finder (WITH RECURSIVE)", () => {
  it("the query is a real recursive CTE over nox_check_swap", () => {
    expect(CHAIN_SQL).toMatch(/^WITH RECURSIVE/);
    expect(CHAIN_SQL).toContain("nox_check_swap");
  });

  it("finds Priya -> Quinn -> Remy -> Priya on the first click, where no cover and no straight trade works", async () => {
    const chain = await findChain(db);
    expect(chain.found).toBe(true);
    expect(chain.people).toBe(3);
    expect(chain.direct_covers).toBe(0);
    expect(chain.sizes["2"] ?? 0).toBe(0);
    expect(chain.sizes["3"]).toBeGreaterThanOrEqual(1);
    expect(chain.steps.map((s) => `${s.from.name}>${s.to.name}`)).toEqual(["Priya>Quinn", "Quinn>Remy", "Remy>Priya"]);
    expect(chain.steps[0].shift.label).toBe("Close");
    expect(chain.message).toBe("3-way rotation found: Priya -> Quinn -> Remy -> Priya. Everyone keeps 11 hours' rest or more.");
    // every worker ends at or above the rule, nobody overlaps
    for (const w of chain.workers) {
      expect(w.ok).toBe(true);
      if (w.shortest_rest_hours !== null) expect(w.shortest_rest_hours).toBeGreaterThanOrEqual(11);
    }
    expect(chain.check?.rows.some((r) => r.overlap)).toBe(false);
    expect(chain.sql.text).toBe(CHAIN_SQL);
    expect(chain.ms).toBeGreaterThanOrEqual(0);
  });

  it("each direct alternative really is illegal", async () => {
    const chain = await findChain(db);
    const [close, open] = chain.steps.map((s) => s.shift.id);
    const ids = Object.fromEntries(chain.workers.map((w) => [w.name, w.id]));
    // Quinn covers outright: closes 23:00, opens 07:00
    expect((await runCheck(db, [{ shift_id: close, to_worker: ids.Quinn }], 11)).allowed).toBe(false);
    // Remy covers outright: opens Monday until 15:00, then the close at 15:00
    expect((await runCheck(db, [{ shift_id: close, to_worker: ids.Remy }], 11)).allowed).toBe(false);
    // straight trade with Quinn: Priya would open at 07:00 and work the night at 23:00
    const trade = await runCheck(db, [{ shift_id: close, to_worker: ids.Quinn }, { shift_id: open, to_worker: ids.Priya }], 11);
    expect(trade.allowed).toBe(false);
    expect(trade.message).toContain("Priya");
  });

  it("respects the rule: at 16.5 hours no 3-way rotation is legal", async () => {
    const chain = await findChain(db, { rule: 16.5 });
    expect(chain.found).toBe(false);
    expect(chain.message).toContain("No legal rotation");
  });

  it("finds rotations on the real 12-person schedule too, fast enough to run on a click", async () => {
    const hero = await db.query<any>("SELECT id FROM shifts WHERE demo_tag = 'hero'");
    const chain = await findChain(db, { shiftId: hero.rows[0].id });
    expect(chain.found).toBe(true);
    expect(chain.people).toBe(3);
    expect(chain.ms).toBeLessThan(3000);
    expect(chain.check?.allowed).toBe(true);
  });

  it("finds a 4-person rotation when no 3-person one exists", async () => {
    // A private team where only a 4-way rotation keeps everyone legal.
    const [a, b, c, d] = [await addWorker(db, "Wa"), await addWorker(db, "Wb"), await addWorker(db, "Wc"), await addWorker(db, "Wd")];
    await db.query("UPDATE workers SET is_simulation = true WHERE id = ANY($1::int[])", [[a, b, c, d]]);
    const tag = async (id: number) => db.query("UPDATE shifts SET demo_tag = 'chain-test', is_simulation = true WHERE id = $1", [id]);
    const day = (d: number, h: number) => new Date(Date.UTC(2027, 0, 4 + d, h)).toISOString();
    // Four closes on four days. Short early shifts block each worker from every close but one, so the only
    // legal ring is a -> b -> c -> d -> a. Only the closes are tagged, so only they can change hands.
    const sa = await addShift(db, a, day(0, 15), day(0, 23)); // a: Mon close (target)
    const sb = await addShift(db, b, day(1, 15), day(1, 23)); // b: Tue close
    const sc = await addShift(db, c, day(2, 15), day(2, 23)); // c: Wed close
    const sd = await addShift(db, d, day(3, 15), day(3, 23)); // d: Thu close
    // blockers: each worker can take only the shift of the worker before them in the ring a -> b -> c -> d -> a
    const ba = await addShift(db, a, day(1, 7), day(1, 9)); // 09:00 to a 15:00 close is 6h: blocks sb for a
    const ba2 = await addShift(db, a, day(2, 7), day(2, 9)); // blocks sc for a
    const bb = await addShift(db, b, day(2, 7), day(2, 9)); // blocks sc for b
    const bb2 = await addShift(db, b, day(3, 7), day(3, 9)); // blocks sd for b
    const bc = await addShift(db, c, day(3, 7), day(3, 9)); // blocks sd for c
    const bc2 = await addShift(db, c, day(0, 7), day(0, 9)); // blocks sa for c
    const bd = await addShift(db, d, day(0, 7), day(0, 9)); // blocks sa for d
    const bd2 = await addShift(db, d, day(1, 7), day(1, 9)); // blocks sb for d
    for (const id of [sa, sb, sc, sd]) await tag(id);
    await db.query("UPDATE shifts SET is_simulation = true WHERE id = ANY($1::int[])", [[ba, ba2, bb, bb2, bc, bc2, bd, bd2]]);
    await db.query("UPDATE shifts SET demo_tag = 'chain-test-target' WHERE id = $1", [sa]);
    const chain = await findChain(db, { shiftId: sa, rule: 11 });
    expect(chain.found).toBe(true);
    expect(chain.people).toBe(4);
    expect(chain.sizes["3"] ?? 0).toBe(0);
    expect(chain.steps.map((s) => s.to.name)).toEqual(["Wb", "Wc", "Wd", "Wa"]);
  });
});

describe("atomic apply", () => {
  it("commits every move in one transaction, bumps each version, and Reset puts it back", async () => {
    const chain = await findChain(db);
    const ids = chain.moves.map((m) => m.shift_id);
    const before = await owners(ids);
    const out = await applyChain(db, { moves: chain.moves, commit: true });
    expect(out.status).toBe("committed");
    expect(out.lock_ids).toEqual([...out.lock_ids].sort((a, b) => a - b));
    expect(out.lock_ids.length).toBe(3);
    expect(out.steps.map((s) => s.what)).toContain("COMMIT");
    const after = await owners(ids);
    for (const m of chain.moves) {
      const row = after.find((r) => r.id === m.shift_id);
      const b = before.find((r) => r.id === m.shift_id);
      expect(row.name).toBe(chain.workers.find((w) => w.id === m.to_worker)!.name);
      expect(row.version).toBe(b.version + 1);
    }
    // the stale plan cannot be applied twice
    await expect(applyChain(db, { moves: chain.moves, commit: true })).rejects.toThrow(/schedule changed/);
    // Reset restores the chain team and keeps the Proof Line exact
    const r = await reset(new Request("http://localhost/api/reset", { method: "POST" }), { deploy: { context: "deploy-preview" } });
    expect(r.status).toBe(200);
    expect((await owners(ids)).map((x) => x.name)).toEqual(before.map((x) => x.name));
    expect((await findChain(db)).found).toBe(true);
    const b: any = await (await board(new Request("http://localhost/api/board"), { deploy: { context: "deploy-preview" } })).json();
    expect(b.counts.seeded_refused).toBe(14);
    expect(b.counts.seeded_requests).toBe(40);
    expect(b.counts.seeded_people).toBe(12);
  });

  it("rolls the whole plan back when any one worker would break the rule", async () => {
    const chain = await findChain(db);
    const ids = Object.fromEntries(chain.workers.map((w) => [w.name, w.id]));
    const [close, open] = chain.steps.map((s) => s.shift.id);
    const h = await snapshot();
    // Quinn is fine, Priya ends with 8 hours' rest: nothing may be written
    const out = await applyChain(db, {
      moves: [
        { shift_id: close, to_worker: ids.Quinn },
        { shift_id: open, to_worker: ids.Priya },
      ],
      commit: true,
    });
    expect(out.status).toBe("refused");
    expect(out.workers.find((w) => w.name === "Priya")!.ok).toBe(false);
    expect(out.workers.find((w) => w.name === "Quinn")!.ok).toBe(true);
    expect(out.message).toBe("No. Priya would finish at 15:00 and start at 23:00: 8 hours' rest, rule is 11.");
    expect(out.steps.map((s) => s.what)).toContain("ROLLBACK: nothing was written");
    expect(await snapshot()).toBe(h);
  });

  it("is all or nothing: a failure on the third UPDATE leaves the first two unwritten", async () => {
    const chain = await findChain(db);
    const third = chain.moves[2].shift_id;
    const h = await snapshot();
    await db.query(`CREATE FUNCTION fail_third() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`);
    await db.query(`CREATE TRIGGER fail_third BEFORE UPDATE ON shifts FOR EACH ROW WHEN (OLD.id = ${third}) EXECUTE FUNCTION fail_third()`);
    await expect(applyChain(db, { moves: chain.moves, commit: true })).rejects.toThrow(/disk full/);
    expect(await snapshot()).toBe(h);
    const reqs = await db.query<any>("SELECT count(*) AS n FROM swap_requests WHERE reason = 'chain'");
    expect(Number(reqs.rows[0].n)).toBe(0);
  });

  it("two applies racing for the same workers: one commits, the other waits on the lock and is refused", async () => {
    const chain = await findChain(db);
    const results = await Promise.allSettled([applyChain(db, { moves: chain.moves, commit: true }), applyChain(db, { moves: chain.moves, commit: true })]);
    const ok = results.filter((r) => r.status === "fulfilled" && r.value.status === "committed");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(ok.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason.message)).toMatch(/changed|kept changing/);
    const versions = await owners(chain.moves.map((m) => m.shift_id));
    for (const v of versions) expect(v.version).toBe(2);
  });

  it("production: POST /api/chain apply runs the whole transaction, then rolls back on purpose", async () => {
    const chain = await findChain(db);
    const h = await snapshot();
    const res = await chainFn(post({ action: "apply", moves: chain.moves }), { deploy: { context: "production" }, ip: "203.0.113.9" });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.outcome.status).toBe("verified");
    expect(body.outcome.dry_run).toBe(true);
    expect(body.outcome.message).toBe("Verified in Postgres; switch to the sandbox branch to commit changes for real.");
    expect(body.outcome.steps.map((s: any) => s.what)).toContain("ROLLBACK on purpose: this is the live site");
    expect(await snapshot()).toBe(h);
    // and restore is sandbox only
    expect((await chainFn(post({ action: "restore" }), { deploy: { context: "production" } })).status).toBe(403);
  });

  it("sandbox: POST /api/chain find, apply, restore", async () => {
    const ctx = { deploy: { context: "deploy-preview" } };
    const found: any = await (await chainFn(post({ action: "find" }), ctx)).json();
    expect(found.chain.found).toBe(true);
    const applied: any = await (await chainFn(post({ action: "apply", moves: found.chain.moves }), ctx)).json();
    expect(applied.outcome.status).toBe("committed");
    const again: any = await (await chainFn(post({ action: "find" }), ctx)).json();
    expect(again.chain.steps[0]?.from.name).not.toBe("Priya");
    expect((await chainFn(post({ action: "restore" }), ctx)).status).toBe(200);
    const back: any = await (await chainFn(post({ action: "find" }), ctx)).json();
    expect(back.chain.message).toContain("Priya -> Quinn -> Remy -> Priya");
    expect(await chainTargetId(db)).not.toBeNull();
  });

  it("rejects malformed plans with plain words", async () => {
    const ctx = { deploy: { context: "deploy-preview" } };
    const bad = async (moves: unknown) => (await (await chainFn(post({ action: "apply", moves }), ctx)).json()).error;
    expect(await bad([])).toBe("There is no plan to apply.");
    expect(await bad([{ shift_id: "x", to_worker: 1 }])).toBe("Each step needs a shift and the coworker who takes it.");
    expect(await bad([{ shift_id: 1, to_worker: 3 }, { shift_id: 1, to_worker: 4 }])).toBe("A plan can move each shift only once.");
  });
});
