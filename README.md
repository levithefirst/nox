# Nox: swap a shift from your phone, and it says no if either of you would get under 11 hours' rest  
Close at 23:00, open at 07:00: 8 hours' rest. Nox refuses that swap, shows both shift times, and finds you a legal swap tonight. When nobody can cover a shift directly, it finds a 3-way rotation instead. And with **The Leash**, an AI agent can propose a whole swap plan, but Postgres checks every step and vetoes anything that breaks the rest rule before a person can apply it.  
**Try it in 90 seconds (no login):** 0 to 20s: read the refusal on the first screen. 20 to 45s: compare it with the plain swap app that approves the same swap, then tap 8h on the rest dial (11h, 10h, 8h presets) and watch the headline, the dial and the verdict flip together. 45 to 70s: tap "Find me a legal swap tonight". 70 to 90s: open "Try to break it", break the schedule, and press Reset. Then jump to **The Leash** and run the stored "3-way crunch" scenario, and to **Swap chains** to see the 3-way rotation found in recursive SQL.  
**Proof Line:** Seeded demo data: a 30-day schedule, 12 people, 40 swap requests, 14 refused for breaking the 11-hour rest rule, each showing both shift times so you can re-check it by subtracting. Live refusals from real visits are counted separately on the site. Measured: 14 of 40 seeded swaps refused as of Dec 11, 2026 (re-run it with `npm run proof-line`, output in [docs/proof-line.md](docs/proof-line.md)).  
**Why Netlify?** Every swap is checked and written in one Netlify Database transaction, and "Try to break it" is a deploy preview with its own Netlify Database branch, so judges can break the data while the real site stays safe. Netlify AI Gateway reads a photo of a paper schedule, and you confirm the rows before anything is saved. The Leash uses the same gateway for its live prompts, and every plan it proposes is checked in Netlify Database before anything can be applied.  
**What we do not claim:** Nox is not legal advice, and 11 hours is not the rule everywhere, so the rule is editable and shows its source. The demo schedule and its refusals are seeded. The photo import only proposes rows.  
Try it: [nox-guard.netlify.app](https://nox-guard.netlify.app) · Break it safely: [deploy-preview-1--nox-guard.netlify.app](https://deploy-preview-1--nox-guard.netlify.app) · Demo video: [youtu.be/XSygSwvLTc4](https://youtu.be/XSygSwvLTc4) · Code: [github.com/levithefirst/nox](https://github.com/levithefirst/nox)  
Built by levithefirst for Netlify Unwrapped, Week 2, Track 2: Work tools. Judges: Matt Biilmann and Wade Wegner.  
The first screen makes no AI call, so it loads fast and costs almost nothing in credits.  
Core primitive: Netlify Database (rest check, transactions, preview branches). Second primitive: Netlify AI Gateway (cached photo import and The Leash's live prompts).

| Desktop (1440 px) | Phone (390 px) |
|---|---|
| ![Nox on desktop: the refusal, the plain swap app that approves it, and the Netlify at work strip](docs/screenshots/nox-desktop.png) | ![Nox on a phone: the refusal and the database branch label](docs/screenshots/nox-mobile.png) |

**On screen, all from one `GET /api/board`:** the refusal, a "Plain swap app" card whose answer is a real overlap-only SQL query (it approves the same swap), a "No, but this one works" line inside the refusal with the next best legal swap (the first row of the legal swap finder query) and a one tap button to try it, a "Copy refusal" button, and a "Netlify at work" strip with the deploy context, the database branch, swaps checked in SQL, refusals stored, and AI Gateway live calls next to the answers cached in Postgres.

## How it works

1. **You ask to swap.** Pick your shift and a coworker, or tap "Find me a legal swap tonight".
2. **Postgres checks the rest.** One SQL function, `nox_check_swap`, lays out both workers' schedules as they would be after the swap and measures every rest gap the swap touches: before and after the moved shift, for both of you. Times are real `timestamptz` values, so a close at 23:00 and an open at 07:00 the next morning is 8 hours, not a negative number.
3. **Nox says yes or no, with the numbers.** Allowed swaps are written. Refused ones are written too, as a refusal that keeps both shift times, the rest in hours, the rule, and the exact SQL and parameters that refused it.

The first screen opens on a refusal that SQL computes from the seeded schedule on every page load: Ben wants to hand over Monday's close, Ana offers to take it, and Ana opens on Tuesday at 07:00.

## The rest-check SQL

The function lives in [`netlify/database/migrations/20261211090000_create_schema/migration.sql`](netlify/database/migrations/20261211090000_create_schema/migration.sql). In short:

```sql
-- moves: [{"shift_id": 23, "to_worker": 1}] = who works which shift after the swap
WITH requested AS (...),                 -- the moves, from jsonb
moved AS (...),                          -- the shifts that change hands
affected AS (...),                       -- giver and taker
after_swap AS (                          -- both workers' schedules as they would be
  SELECT s.id, COALESCE(mv.to_worker, s.worker_id) AS wid, s.starts_at, s.ends_at, (mv.id IS NOT NULL) AS is_moved
  FROM shifts s LEFT JOIN moved mv ON mv.id = s.id
  WHERE COALESCE(mv.to_worker, s.worker_id) IN (SELECT wid FROM affected)
),
gaps AS (                                -- each shift next to the one before it
  SELECT wid, LAG(ends_at) OVER w AS prev_end, starts_at AS next_start, ...
  FROM after_swap WINDOW w AS (PARTITION BY wid ORDER BY starts_at, id)
)
SELECT ..., EXTRACT(EPOCH FROM (next_start - prev_end)) / 3600.0 AS rest_hours,
       rest_hours < rule_hours AS too_short, next_start < prev_end AS overlap
FROM gaps
WHERE prev_end IS NOT NULL
  AND (prev_moved OR next_moved OR <the gap now spans a shift the giver handed over>);
```

A swap is refused if any returned gap is under the rule or negative (two shifts at once). 11.0 hours exactly is allowed: the rule is "at least". The app calls it as:

```sql
SELECT c.*, p.label AS prev_label, n.label AS next_label
FROM nox_check_swap($1::jsonb, $2::numeric) c
JOIN shifts p ON p.id = c.prev_shift_id
JOIN shifts n ON n.id = c.next_shift_id
```

The same function powers the refusal on screen, the rule slider, "Find me a legal swap tonight" (one `CROSS JOIN LATERAL` query over every coworker), the heatmap's colours, the import confirm step, and the 40 seeded swaps. The site shows the exact query and parameters in the dark SQL panel, and can show the function body straight from Postgres (`pg_get_functiondef`).

## One transaction per swap, and why advisory locks

Every swap ([`netlify/lib/swap.ts`](netlify/lib/swap.ts)) runs on one connection from `getDatabase().pool`:

1. `BEGIN`
2. `SELECT pg_advisory_xact_lock(4242, worker_id)` for the giver and the taker, lowest id first
3. re-read the shifts `FOR UPDATE` and confirm who owns them now (if they changed hands, roll back and start again)
4. run `nox_check_swap` against the committed schedule
5. refused: insert the refusal with `sql_text` and `sql_params`, mark the request refused, `COMMIT`. Allowed: move the shifts, bump `version`, `COMMIT`.

I picked transaction-scoped advisory locks on worker ids over `SELECT ... FOR UPDATE` alone because the dangerous race is about rows that do not exist yet. In the demo race, Tam has no shift on Monday or Tuesday, so there is nothing to lock with `FOR UPDATE`: two swaps could each see a free Tam and both commit. A lock on "Tam, the worker" covers that. Locking in a fixed order (lowest id first) means two swaps between the same people cannot deadlock. The transaction stays at Read Committed, so after the second request gets the lock, its next statement sees the first request's committed swap. I chose this over `SERIALIZABLE` because it never needs a retry loop and the wait is visible, which is the point of the demo.

**Why `pool` and not `sql`:** `@netlify/database` gives you `sql` (a tagged template, one query per call) and `pool` (a `pg.Pool`, or Neon's Pool in serverless mode). A transaction needs `BEGIN`, the queries and `COMMIT` on the same connection, so swaps use `pool.connect()`. No extra Postgres driver is needed in the functions. `pg` is listed in `package.json` only for tests and scripts that talk to a plain local Postgres.

**Simulate Race Condition** fires two swaps at the same moment, on two separate connections: Rae gives her Monday close to Tam, Sol gives her Tuesday open to Tam. Each is legal alone. Together Tam would close at 23:00 and open at 07:00. The request that gets the lock first holds it for 600 ms on purpose so you can see the other one wait; the second then re-checks and is refused with "8 hours' rest". Rae, Sol and Tam are demo-only workers, so the 12-person schedule is never touched, and their shifts are put back afterwards so the race can run again. On production the race also deletes its own swap and refusal rows, so live data ends exactly as it started. Refusals from the race are stored with `source = 'simulation'` and never counted as live.

## "Try to break it": a deploy preview with its own database branch

Netlify gives every deploy preview its own Netlify Database branch, copied from production when the preview is first created. "Try to break it" is one long-lived deploy preview, not a branch per visitor. In it you can delete or edit shifts, try any swap or trade, save a different rule, run the race, and read every refusal with its SQL. The live site is not affected.

How the code knows where it is: every function reads Netlify's deploy context (`context.deploy.context`: `production`, `deploy-preview`, `branch-deploy`, or `dev` under `netlify dev`). The page shows a badge: "Live site" on production, "Sandbox: deploy preview" plus the database endpoint label in a preview. On production, editing shifts, saving the rule and Reset return 403 with a plain explanation, and the controls are hidden.

**Reset sandbox** calls `nox_reset_demo()`, the same function the seed migration calls. It restores the seeded schedule, the 40 seeded swaps and their refusals, and the 11-hour rule in the current database branch only. It refuses to run when the context is `production`.

The button's link comes from the build-time variable `NOX_BREAK_URL` (set in Netlify to https://deploy-preview-1--nox-guard.netlify.app). Without it, the button falls back to that same URL, so it works in local dev too. On the sandbox itself the card says you are already in it.

## The Leash and Swap Chains: "AI is for the words. Postgres is for the truth."

Both live in one section of the page, with jump links "The Leash" and "Swap chains" in the header. Code: [`netlify/functions/leash.ts`](netlify/functions/leash.ts), [`netlify/lib/leash.ts`](netlify/lib/leash.ts), [`netlify/functions/chain.ts`](netlify/functions/chain.ts), [`netlify/lib/chain.ts`](netlify/lib/chain.ts), and the migration [`20261212100000_chain_and_leash`](netlify/database/migrations/20261212100000_chain_and_leash/migration.sql).

### The Leash

An AI agent proposes swap plans, and Postgres decides. The agent only ever returns JSON, and nothing it says is written anywhere.

1. **Ask.** Pick one of three stored scenarios, or describe the swap you need in your own words (8 to 400 characters), for example "Kofi can't do his Monday close. Who can cover it?".
2. **Propose.** A stored scenario replays a saved plan with 0 AI credits. Your own words go to a model through Netlify AI Gateway, which proposes a plan of up to 6 steps.
3. **Check.** Every step goes through the same `nox_check_swap` rest check, live, in one check over all the moves at once, so two moves that are fine alone but clash together are caught. A step that names a shift or coworker that does not exist counts as a veto too.
4. **Veto and retry.** If any step breaks the rule, the exact veto, with the times and rest hours, goes back to the agent, which proposes a corrected plan. This runs for up to 3 rounds.
5. **Apply, by a person.** Only a plan that passes every check is offered, and a person presses the button to apply it. The Leash itself never writes to the schedule.

On the live site, the stored "3-way crunch" scenario shows this: round 1 proposes Priya to Quinn, and Postgres vetoes it because Quinn would close at 23:00 and open at 07:00, 8 hours' rest. Round 2 tries a straight trade, and Postgres vetoes it because Priya would finish at 15:00 and start at 23:00, 8 hours' rest. Round 3 proposes the rotation Priya to Quinn to Remy to Priya, every step passes, and a person can apply it.

Live prompts are limited to 5 per person per hour, and every round counts as one AI Gateway call against the site's daily cap. If the gateway is not available, the page says so and the stored scenarios still work, with every rest check still live.

### Swap Chains

When nobody can cover a shift outright and no straight trade is legal, a rotation often is: Priya's close goes to Quinn, Quinn's open goes to Remy, and Remy's open goes to Priya. One `WITH RECURSIVE` query in Postgres walks those rotations. Every hop is checked with `nox_check_swap`, so a path only grows while its newest worker stays legal, and the loop closes only if the first person stays legal too. It looks for rotations of 3 or 4 people and prefers the shortest one with the most rest. The search only reads.

On the demo team, the first click finds "3-way rotation found: Priya to Quinn to Remy to Priya. Everyone keeps 11 hours' rest or more." with 0 direct covers.

Applying a chain, or a verified Leash plan, runs the whole plan in one transaction: `BEGIN`, advisory locks on every worker involved (lowest id first, the same locks a single swap takes), re-read every shift `FOR UPDATE`, one rest check over every move, update every shift, read the rows back and re-check, then `COMMIT`. If any one worker would break the rule, the whole plan rolls back. On the live site the transaction runs in full, locks and checks included, and then rolls back on purpose, so the demo schedule stays as it is; the sandbox commits it, and Reset sandbox puts it back.

## Photo import, with a confirm step and guardrails

`POST /api/import-photo` sends a photo of a paper schedule to a small vision model through Netlify AI Gateway. No API keys: the gateway sets `OPENAI_API_KEY` and `OPENAI_BASE_URL` for the function. The model is `NOX_AI_MODEL` (default `gpt-4o-mini`).

Every guardrail runs on the server, in this order, before any AI call:

- **Size:** 3 MB cap, checked from `Content-Length` and again on the bytes. Big phone photos are shrunk in the browser first (longest edge 1600 px).
- **Type:** PNG, JPEG or WebP, checked by magic bytes, not the declared type.
- **Empty file:** rejected with a plain message.
- **Cache:** sha256 of the bytes. A photo seen before is answered from `ai_cache` with 0 AI calls.
- **Per-IP limit:** 5 AI calls an hour, counted in Postgres (`rate_limits`, IP stored only as a salted hash).
- **Daily circuit breaker:** `NOX_AI_DAILY_CAP` (default 40) calls a day across the whole site. Past it, the site says so and points to the samples and manual entry.
- **The call itself:** temperature 0, `max_tokens` 800, JSON output.

The model's answer is never trusted: rows are validated (`worker`, `date`, `start`, `end`), bad ones are flagged for you to fix, and a blurry photo or a photo that is not a schedule gets a plain answer and an offer to type the shifts in.

**Nothing is written until you press "Confirm these shifts".** The rows land in an editable table first. Confirm runs plain SQL in one transaction (find or add the worker, insert the shifts, take the same worker locks) and then the same `nox_check_swap` rest check, and lists any rest problems. In the sandbox and locally the shifts are saved and show up on the heatmap. On the live site the transaction rolls back after the check, so visitors cannot change the demo schedule for the next judge.

**Three samples** live in [`public/samples/`](public/samples): clean, blurry and not a schedule. Their answers are stored in `ai_cache` by the sha256 of each file, by the migration `20261211090300_sample_ai_cache`, so trying them costs 0 AI calls. I wrote those three answers by hand to match each picture, because the AI Gateway only runs on a deployed site; the page labels them "Sample, answered from cache". The sample pictures are made by `scripts/samples-src/render.cjs` from HTML, so there are no real people's schedules in the repo.

## Running locally

```sh
npm install
netlify dev
# in another terminal, once: apply the migrations to the local Netlify Database
netlify database migrations apply
```

Open http://localhost:8888. `netlify dev` starts a local Netlify Database for you. It is an in-process Postgres emulator that runs every connection in one shared session, so it cannot show two transactions racing; the race button says so instead of faking it. To see the race locally, point the functions at a real Postgres with a `.env` file (see `.env.example`):

```sh
NOX_DB_URL=postgres://postgres:postgres@localhost:5432/nox_dev
```

and apply the migrations to it with `psql -f` in folder order. Deployed Netlify Database is real Postgres, so the race works there with no setting.

To rehearse production behaviour locally, set `NOX_CONTEXT_OVERRIDE=production` in `.env` (ignored anywhere except local dev).

## Tests

```sh
createdb nox_test   # a local Postgres 16 or newer
npm test            # vitest, 71 tests against a fresh database per test
npm run lint        # copy lint, no-polling lint, pinned dependencies, WCAG contrast of the theme tokens
npm run proof-line  # re-measure the Proof Line from an empty database
```

The tests apply every migration to an empty database, exactly as a deploy does, then cover: the hero refusal and its exact wording, the rule flipping it at 8 hours, rest across midnight, a night shift that crosses midnight, exactly 11.0 hours allowed, 10.5 refused, overlapping shifts, trades that break the rule for either worker, a legal swap bumping `version`, two concurrent swaps where exactly one commits and the other is refused after waiting for the lock, no deadlock when two swaps lock the same workers in opposite directions, the race leaving production rows unchanged, every photo guardrail (clean, blurry and non-schedule samples from cache, oversized, wrong type, empty, 5 an hour, daily cap), the confirm step saving in a preview and rolling back on production, and Reset refusing on production. Later rounds added tests for Swap Chains (the recursive query, the 3-way and 4-person rotations, all-or-nothing applies and racing applies) and for The Leash (vetoes fed back to the agent, the 3-round limit, made-up ids turned into vetoes, live checks that follow the rule, and the rate limit and daily cap).

## Credit safety

- **No polling.** Data loads on page load and after you press something. No `setInterval`, no timers that call the API, no scheduled or background functions, no health checks that touch the database. `scripts/check-no-polling.mjs` fails the lint if any appear. Netlify Database can sleep after 5 idle minutes.
- **The first screen makes no AI call.** One request, `GET /api/board`, loads the refusal, the heatmap, the counts and recent refusals.
- **Cached AI.** Samples and repeat photos are answered from Postgres. 5 calls an hour per person, a daily cap for the whole site, 800 tokens max per call.
- **Rate limits** on swaps (30 an hour), races (20 an hour) and confirmed imports (20 an hour) on the live site.

## The Proof Line, measured

The 40 seeded swap requests go through `nox_check_swap` in order inside `nox_reset_demo()`; the ones that pass are applied before the next is checked. 14 are refused. The command and its full output are in [`docs/proof-line.md`](docs/proof-line.md). On the site, the seeded figure and the live figure are shown apart: "Seeded demo: 40 swap requests, 14 refused" and "Live refusals on this site", which counts only refusals with `source = 'live'`, read from Postgres on page load.

## What's next

- Rest-rule presets with their sources for more countries (the dial already has 11h, 10h and 8h).
- A shareable offer link that opens on a pre-checked swap for one coworker.
- A rest report download for a manager to audit the whole schedule.

## What we do not claim

Nox is not legal advice, and 11 hours is not the rule everywhere, so the rule is editable and shows its source. The demo schedule and its refusals are seeded. The photo import only proposes rows.

The default rule's source: [UK daily rest rule: 11 hours between shifts](https://wagepilot.co.uk/blog/11-hour-rest-rule-uk). The demo window (14 Dec 2026 to 12 Jan 2027) sits in GMT, so UK time and UTC match; the app formats every time in Europe/London.

## Stack

- Vite, React and TypeScript for the page, Tailwind CSS v4 with the Nox light and dark tokens in [`src/styles.css`](src/styles.css)
- Netlify Functions (TypeScript) in [`netlify/functions/`](netlify/functions), shared code in [`netlify/lib/`](netlify/lib), `/api/*` redirected to them in [`netlify.toml`](netlify.toml)
- Netlify Database through `@netlify/database`, migrations in timestamped folders under [`netlify/database/migrations/`](netlify/database/migrations)
- Netlify AI Gateway over its OpenAI-compatible endpoint, no SDK
- Every dependency pinned to an exact version, with `package-lock.json` committed

## Credits

Built by levithefirst. Inter and JetBrains Mono from Fontsource (SIL Open Font License). Named after Nox, the Roman goddess of night: the rest between a closing shift and the next morning's open is the night Nox protects.
