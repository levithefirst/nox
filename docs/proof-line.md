# Proof Line: measured, not typed

The Proof Line's seeded number comes from running the 40 seeded swap requests through the same rest check the app uses (`nox_check_swap`), in order, inside `nox_reset_demo()`. Swaps that pass are applied before the next one is checked, so later requests see the schedule as it would really be.

**Measured result: 14 of 40 seeded swap requests refused.**

Proof Line, with the measured number:

> Proof Line: Seeded demo data: a 30-day schedule, 12 people, 40 swap requests, 14 refused for breaking the 11-hour rest rule, each showing both shift times so you can re-check it by subtracting. Live refusals from real visits are counted separately on the site: [count] as of [date].

The live count only exists once real people use the deployed site, so `[count]` and `[date]` stay as placeholders here. The site reads the live number from Postgres on page load (`refusals.source = 'live'`).

A refused request can have more than one row below when both workers would break the rule. Negative rest means the two shifts overlap. Times are UK time (GMT in this window).

## How to reproduce

```sh
createdb nox_proof
NOX_PROOF_DB_URL=postgres://postgres:postgres@localhost:5432/nox_proof node scripts/proof-line-count.mjs
```

## Command output

```text
$ node scripts/proof-line-count.mjs --write
migrations applied: 20261211090000_create_schema, 20261211090100_seed_demo, 20261211090200_indexes_constraints, 20261211090300_sample_ai_cache
people: 12, days with shifts: 30, rule: 11.0 hours
seeded swap requests: 40, approved: 26, refused: 14

swap | worker | previous shift ends | next shift starts | rest hours
   1 | Kofi   | Thu 31 Dec 07:00 | Thu 31 Dec 07:00 | 0.00
   3 | Gus    | Mon 11 Jan 07:00 | Mon 11 Jan 10:00 | 3.00
   3 | Hana   | Tue 12 Jan 07:00 | Tue 12 Jan 10:00 | 3.00
   4 | Gus    | Tue 15 Dec 07:00 | Tue 15 Dec 10:00 | 3.00
   4 | Hana   | Wed 16 Dec 07:00 | Wed 16 Dec 10:00 | 3.00
   7 | Lena   | Mon 04 Jan 23:00 | Tue 05 Jan 07:00 | 8.00
   9 | Dev    | Fri 18 Dec 07:00 | Fri 18 Dec 11:00 | 4.00
  18 | Eli    | Sat 19 Dec 19:00 | Sat 19 Dec 23:00 | 4.00
  22 | Lena   | Wed 30 Dec 23:00 | Thu 31 Dec 07:00 | 8.00
  24 | Fatima | Sat 09 Jan 07:00 | Sat 09 Jan 10:00 | 3.00
  24 | Hana   | Sun 10 Jan 07:00 | Sun 10 Jan 10:00 | 3.00
  26 | Gus    | Fri 08 Jan 15:00 | Fri 08 Jan 15:00 | 0.00
  31 | Gus    | Thu 31 Dec 19:00 | Thu 31 Dec 23:00 | 4.00
  34 | Fatima | Fri 25 Dec 07:00 | Fri 25 Dec 11:00 | 4.00
  36 | Gus    | Fri 25 Dec 23:00 | Fri 25 Dec 15:00 | -8.00
  37 | Fatima | Sun 20 Dec 07:00 | Sun 20 Dec 10:00 | 3.00
  39 | Ben    | Mon 04 Jan 23:00 | Tue 05 Jan 07:00 | 8.00
  39 | Lena   | Tue 05 Jan 23:00 | Wed 06 Jan 07:00 | 8.00
```
