import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PoolLike } from "../netlify/lib/db.js";
import reset from "../netlify/functions/reset.js";
import rule from "../netlify/functions/rule.js";
import shift from "../netlify/functions/shift.js";
import board from "../netlify/functions/board.js";
import { closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterAll(closePool);

const post = (url: string, body: unknown = {}) =>
  new Request(`http://localhost/api/${url}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

describe("sandbox controls", () => {
  it("Reset refuses to run on production", async () => {
    const res = await reset(post("reset"), { deploy: { context: "production" } });
    expect(res.status).toBe(403);
  });

  it("editing shifts and saving the rule refuse on production", async () => {
    expect((await shift(post("shift", { id: 1, action: "delete" }), { deploy: { context: "production" } })).status).toBe(403);
    expect((await rule(post("rule", { hours: 8 }), { deploy: { context: "production" } })).status).toBe(403);
  });

  it("in a deploy preview: break the schedule, then Reset restores it", async () => {
    const ctx = { deploy: { context: "deploy-preview" } };
    const hero = await db.query<any>("SELECT id FROM shifts WHERE demo_tag = 'hero'");
    expect((await shift(post("shift", { id: hero.rows[0].id, action: "delete" }), ctx)).status).toBe(200);
    expect((await rule(post("rule", { hours: 6 }), ctx)).status).toBe(200);
    let b = await (await board(new Request("http://localhost/api/board"), ctx)).json();
    expect(b.hero).toBeNull();
    expect(b.rule.hours).toBe(6);
    const r = await reset(post("reset"), ctx);
    expect(r.status).toBe(200);
    b = await (await board(new Request("http://localhost/api/board"), ctx)).json();
    expect(b.hero.check.message).toBe("No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
    expect(b.counts.seeded_refused).toBe(14);
    expect(b.deploy.isSandbox).toBe(true);
  });
});
