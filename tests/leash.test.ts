import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolLike } from "../netlify/lib/db.js";
import leash from "../netlify/functions/leash.js";
import chainFn from "../netlify/functions/chain.js";
import board from "../netlify/functions/board.js";
import { checkPlan, MAX_ROUNDS, parsePlan, SIGNATURE } from "../netlify/lib/leash.js";
import { closePool, freshDatabase } from "./helpers.js";

let db: PoolLike;
beforeEach(async () => {
  db = await freshDatabase();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.NOX_AI_DAILY_CAP;
});
afterAll(closePool);

const post = (body: unknown) =>
  new Request("http://localhost/api/leash", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const preview = (ip = "198.51.100.7") => ({ deploy: { context: "deploy-preview" }, ip });

async function snapshot() {
  const { rows } = await db.query<any>(
    `SELECT (SELECT md5(string_agg(id || ':' || worker_id || ':' || version, ',' ORDER BY id)) FROM shifts) AS shifts,
            (SELECT count(*) FROM swap_requests) AS requests, (SELECT count(*) FROM refusals) AS refusals`,
  );
  return rows[0];
}

async function shiftOf(worker: string, startsAt: string) {
  const { rows } = await db.query<any>("SELECT s.id FROM shifts s JOIN workers w ON w.id = s.worker_id WHERE w.name = $1 AND s.starts_at = $2", [worker, startsAt]);
  return rows[0].id as number;
}
async function workerId(name: string) {
  const { rows } = await db.query<any>("SELECT id FROM workers WHERE name = $1", [name]);
  return rows[0].id as number;
}

/** A fake AI Gateway: answers in order, records what it was sent. */
function fakeGateway(answers: unknown[]) {
  process.env.OPENAI_API_KEY = "test-key-not-real";
  process.env.OPENAI_BASE_URL = "https://gateway.example.test";
  const sent: any[] = [];
  const fetchMock = vi.fn(async (_url: string, init: any) => {
    sent.push(JSON.parse(init.body));
    const next = answers[Math.min(sent.length - 1, answers.length - 1)];
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof next === "string" ? next : JSON.stringify(next) } }] }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { sent, fetchMock };
}

describe("stored scenarios: 0 AI credits, every check live", () => {
  it("board lists the three scenarios without calling the AI Gateway", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const b: any = await (await board(new Request("http://localhost/api/board"), preview())).json();
    expect(b.leash_scenarios.map((s: any) => s.title)).toEqual([
      "Cover Ben's Friday close without breaking Ana's Saturday open",
      "Solve a 3-way shift crunch where no single person can cover",
      "Give Ana Saturday morning off while keeping every worker above 11h rest",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(SIGNATURE).toBe("AI is for the words. Postgres is for the truth.");
  });

  it("Ben's Friday close: Postgres vetoes Ana with exact times, then passes Gus", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = await snapshot();
    const res: any = await (await leash(post({ scenario: "ben-friday-close" }), preview())).json();
    const l = res.leash;
    expect(l.mode).toBe("stored");
    expect(l.ai_calls).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(l.rounds.length).toBe(2);
    expect(l.rounds[0].allowed).toBe(false);
    // Ana opens on Friday until 15:00, so the close starts with no rest at all, and it ends 8 hours before her Saturday open.
    expect(l.rounds[0].steps[0].vetoes).toEqual([
      "No. Ana would finish at Fri 15:00 and start again right away (0 hours' rest, rule is 11).",
      "No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.",
    ]);
    expect(l.rounds[0].steps[0].worst.rest_hours).toBe(0);
    expect(l.rounds[0].feedback).toContain("Step 1 vetoed by Postgres: No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
    expect(l.rounds[1].allowed).toBe(true);
    expect(l.rounds[1].steps[0].taker.name).toBe("Gus");
    expect(l.verified).toBe(true);
    expect(l.moves).toEqual([{ shift_id: await shiftOf("Ben", "2026-12-18T15:00:00Z"), to_worker: await workerId("Gus"), from_worker: await workerId("Ben") }]);
    expect(await snapshot()).toEqual(before);
    const runs = await db.query<any>("SELECT runs FROM leash_scenarios WHERE id = 'ben-friday-close'");
    expect(runs.rows[0].runs).toBe(1);
  });

  it("3-way crunch: cover vetoed, straight trade vetoed, rotation verified, then a person applies it atomically", async () => {
    const before = await snapshot();
    const res: any = await (await leash(post({ scenario: "three-way-crunch" }), preview())).json();
    const l = res.leash;
    expect(l.rounds.map((r: any) => r.allowed)).toEqual([false, false, true]);
    expect(l.rounds[0].steps[0].message).toBe("No. Quinn would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
    // the straight trade: Quinn is fine, Priya's new Tuesday open ends 8 hours before her Tuesday night
    expect(l.rounds[1].steps[0].allowed).toBe(true);
    expect(l.rounds[1].steps[1].message).toBe("No. Priya would finish at 15:00 and start at 23:00: 8 hours' rest, rule is 11.");
    expect(l.rounds[2].steps.every((s: any) => s.allowed)).toBe(true);
    expect(l.moves.length).toBe(3);
    expect(await snapshot()).toEqual(before);
    // Human in the loop: the verified plan goes through the same atomic transaction as a chain.
    const applied: any = await (await chainFn(new Request("http://localhost/api/chain", { method: "POST", body: JSON.stringify({ action: "apply", moves: l.moves }) }), preview())).json();
    expect(applied.outcome.status).toBe("committed");
    // Run it again: the plan is now stale, and Postgres says so instead of guessing.
    const again: any = await (await leash(post({ scenario: "three-way-crunch" }), preview())).json();
    expect(again.leash.verified).toBe(false);
  });

  it("checks are live: change the rule and the same stored plan gets a different answer", async () => {
    const ok: any = await (await leash(post({ scenario: "ana-saturday-off" }), preview())).json();
    expect(ok.leash.verified).toBe(true);
    expect(ok.leash.rounds[1].steps[0].message).toBe("Allowed. Kofi would finish at 15:00 and open at 07:00: 16 hours' rest, rule is 11.");
    await db.query("UPDATE rules SET min_rest_hours = 16.5 WHERE id = 1");
    const no: any = await (await leash(post({ scenario: "ana-saturday-off" }), preview())).json();
    expect(no.leash.rule).toBe(16.5);
    expect(no.leash.verified).toBe(false);
    expect(no.leash.rounds[1].steps[0].message).toBe("No. Kofi would finish at 15:00 and open at 07:00: 16 hours' rest, rule is 16.5.");
  });

  it("an unknown scenario is a 404", async () => {
    expect((await leash(post({ scenario: "nope" }), preview())).status).toBe(404);
  });
});

describe("checkPlan", () => {
  it("catches two moves that are fine alone but clash together, on the step that causes it", async () => {
    // Ben's Friday close to Gus is fine. Then give Gus the Saturday open too: 23:00 to 07:00.
    const close = await shiftOf("Ben", "2026-12-18T15:00:00Z");
    const open = await shiftOf("Ana", "2026-12-19T07:00:00Z");
    const gus = await workerId("Gus");
    const r = await checkPlan(db, [
      { shiftId: close, takerId: gus, reason: "" },
      { shiftId: open, takerId: gus, reason: "" },
    ], 11);
    expect(r.steps[0].allowed).toBe(true);
    expect(r.steps[1].allowed).toBe(false);
    expect(r.steps[1].message).toBe("No. Gus would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
    expect(r.allowed).toBe(false);
  });

  it("turns made-up ids into vetoes, never into writes", async () => {
    const r = await checkPlan(db, [
      { shiftId: 999999, takerId: 1, reason: "" },
      { shiftId: 1, takerId: 999999, reason: "" },
    ], 11);
    expect(r.steps.map((s) => s.message)).toEqual(["No. There is no shift 999999 on the schedule.", "No. There is no coworker 999999 on the team."]);
    expect(r.allowed).toBe(false);
  });

  it("parsePlan drops anything off-shape", () => {
    expect(parsePlan("not json").steps).toEqual([]);
    const p = parsePlan('```json\n{"plan":[{"shiftId":"7","takerId":2,"reason":"x"},{"shiftId":"a"}],"note":"n"}\n```');
    expect(p.steps[0]).toMatchObject({ shiftId: 7, takerId: 2, reason: "x" });
    expect(p.steps[1].problem).toBeDefined();
  });
});

describe("live mode: AI Gateway proposes, Postgres vetoes, the agent retries", () => {
  it("feeds the exact veto back and self-corrects in round 2", async () => {
    const close = await shiftOf("Ben", "2026-12-18T15:00:00Z");
    const [ana, hana] = [await workerId("Ana"), await workerId("Hana")];
    const { sent } = fakeGateway([
      { plan: [{ shiftId: close, takerId: ana, reason: "Ana is in on Friday" }], note: "first try" },
      { plan: [{ shiftId: close, takerId: hana, reason: "Hana has 11 hours" }], note: "corrected" },
    ]);
    const before = await snapshot();
    const res = await leash(post({ prompt: "Cover Ben's Friday close please" }), preview());
    expect(res.status).toBe(200);
    const body: any = await res.json();
    const l = body.leash;
    expect(l.mode).toBe("live");
    expect(l.ai_calls).toBe(2);
    expect(sent.length).toBe(2);
    expect(l.rounds.map((r: any) => r.allowed)).toEqual([false, true]);
    // round 2 was sent the Postgres veto, word for word
    const feedback = sent[1].messages.at(-1);
    expect(feedback.role).toBe("user");
    expect(feedback.content).toContain("Step 1 vetoed by Postgres: No. Ana would finish at Fri 15:00 and start again right away (0 hours' rest, rule is 11).");
    expect(feedback.content).toContain("Step 1 vetoed by Postgres: No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
    expect(sent[1].messages.some((m: any) => m.role === "assistant")).toBe(true);
    expect(sent[0].messages[0].content).toContain(`${close} | Ben | Close | Fri 18 Dec 15:00-23:00`);
    expect(sent[0].temperature).toBe(0);
    expect(l.verified).toBe(true);
    expect(l.rounds[1].steps[0].message).toBe("Allowed. Hana would close at 23:00 and start at 10:00: 11 hours' rest, rule is 11.");
    expect(body.ai_live_calls).toBe(2);
    // the agent never writes
    expect(await snapshot()).toEqual(before);
  });

  it(`stops after ${MAX_ROUNDS} rounds if the agent keeps proposing illegal plans`, async () => {
    const close = await shiftOf("Ben", "2026-12-18T15:00:00Z");
    const ana = await workerId("Ana");
    const { sent } = fakeGateway([{ plan: [{ shiftId: close, takerId: ana, reason: "again" }] }]);
    const body: any = await (await leash(post({ prompt: "Cover Ben's Friday close please" }), preview())).json();
    expect(sent.length).toBe(MAX_ROUNDS);
    expect(body.leash.rounds.length).toBe(MAX_ROUNDS);
    expect(body.leash.verified).toBe(false);
    expect(body.leash.moves).toBeNull();
    expect(body.leash.message).toBe("Still vetoed after 3 rounds. Nothing was written. Postgres keeps the schedule as it is.");
  });

  it("is rate limited per IP, and the 6th prompt in an hour never reaches the gateway", async () => {
    const { sent } = fakeGateway([{ plan: [], note: "nothing" }]);
    for (let i = 0; i < 5; i++) expect((await leash(post({ prompt: "Cover Ben's Friday close please" }), preview("192.0.2.1"))).status).toBe(200);
    const calls = sent.length;
    const sixth = await leash(post({ prompt: "Cover Ben's Friday close please" }), preview("192.0.2.1"));
    expect(sixth.status).toBe(429);
    expect(sent.length).toBe(calls);
    // another IP is not affected
    expect((await leash(post({ prompt: "Cover Ben's Friday close please" }), preview("192.0.2.2"))).status).toBe(200);
  });

  it("respects the global daily cap between rounds", async () => {
    process.env.NOX_AI_DAILY_CAP = "1";
    const close = await shiftOf("Ben", "2026-12-18T15:00:00Z");
    const { sent } = fakeGateway([{ plan: [{ shiftId: close, takerId: await workerId("Ana"), reason: "" }] }]);
    const body: any = await (await leash(post({ prompt: "Cover Ben's Friday close please" }), preview())).json();
    expect(sent.length).toBe(1);
    expect(body.leash.rounds.length).toBe(1);
    expect(body.leash.message).toBe("Today's AI Gateway calls are used up. The stored scenarios still work.");
  });

  it("says plainly when the AI Gateway is not set up, without spending the rate limit", async () => {
    const res = await leash(post({ prompt: "Cover Ben's Friday close please" }), preview());
    expect(res.status).toBe(503);
    const rl = await db.query<any>("SELECT count(*) AS n FROM rate_limits WHERE bucket = 'leash'");
    expect(Number(rl.rows[0].n)).toBe(0);
  });

  it("rejects empty or very long prompts", async () => {
    expect((await leash(post({ prompt: "hi" }), preview())).status).toBe(400);
    expect((await leash(post({ prompt: "x".repeat(401) }), preview())).status).toBe(400);
  });
});
