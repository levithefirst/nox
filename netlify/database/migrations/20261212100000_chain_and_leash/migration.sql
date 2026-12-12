-- Round 4: Swap Chains and The Leash.
--
-- 1. A clearly labelled chain scenario on three demo-only workers (Priya, Quinn, Remy).
--    Like the race demo workers they are is_simulation, so the 12-person schedule, the heatmap,
--    the finder and the Proof Line (14 of 40 seeded swaps refused) never see them.
--    Priya cannot work her Monday close. Nobody can cover it outright and no straight trade works,
--    but a 3-way rotation does: Priya -> Quinn -> Remy -> Priya.
-- 2. nox_reset_demo() keeps doing exactly what it did, then puts the chain scenario back.
-- 3. leash_scenarios: three stored agent plans, so the one-click Leash scenarios cost 0 AI credits.
--    Only the plans are stored. Every rest check on them runs live, in Postgres, on each click.

CREATE FUNCTION nox_seed_chain() RETURNS void
LANGUAGE plpgsql
AS $fn$
DECLARE
  priya integer;
  quinn integer;
  remy integer;
BEGIN
  DELETE FROM workers WHERE is_simulation AND name IN ('Priya', 'Quinn', 'Remy');

  INSERT INTO workers (name, is_seeded, is_simulation) VALUES ('Priya', true, true) RETURNING id INTO priya;
  INSERT INTO workers (name, is_seeded, is_simulation) VALUES ('Quinn', true, true) RETURNING id INTO quinn;
  INSERT INTO workers (name, is_seeded, is_simulation) VALUES ('Remy', true, true) RETURNING id INTO remy;

  INSERT INTO shifts (worker_id, starts_at, ends_at, label, is_seeded, is_simulation, demo_tag) VALUES
    -- Priya: Sunday close, the Monday close she cannot work, Tuesday night
    (priya, '2026-12-20 15:00+00', '2026-12-20 23:00+00', 'Close', true, true, 'chain-priya'),
    (priya, '2026-12-21 15:00+00', '2026-12-21 23:00+00', 'Close', true, true, 'chain-target'),
    (priya, '2026-12-22 23:00+00', '2026-12-23 07:00+00', 'Night', true, true, 'chain-priya'),
    -- Quinn: Saturday close, Tuesday open
    (quinn, '2026-12-19 15:00+00', '2026-12-19 23:00+00', 'Close', true, true, 'chain-quinn'),
    (quinn, '2026-12-22 07:00+00', '2026-12-22 15:00+00', 'Open', true, true, 'chain-quinn'),
    -- Remy: Monday open, Thursday open
    (remy, '2026-12-21 07:00+00', '2026-12-21 15:00+00', 'Open', true, true, 'chain-remy'),
    (remy, '2026-12-24 07:00+00', '2026-12-24 15:00+00', 'Open', true, true, 'chain-remy');
END;
$fn$;

ALTER FUNCTION nox_reset_demo() RENAME TO nox_reset_demo_seeded;

CREATE FUNCTION nox_reset_demo() RETURNS jsonb
LANGUAGE plpgsql
AS $fn$
DECLARE
  result jsonb;
BEGIN
  result := nox_reset_demo_seeded();
  PERFORM nox_seed_chain();
  RETURN result;
END;
$fn$;

SELECT nox_seed_chain();

CREATE TABLE leash_scenarios (
  id         text PRIMARY KEY,
  position   integer NOT NULL,
  title      text NOT NULL,
  prompt     text NOT NULL,
  -- [[{"shift": {"worker": "Ben", "starts_at": "..."}, "taker": "Gus", "reason": "..."}], ...] one plan per round
  rounds     jsonb NOT NULL,
  runs       integer NOT NULL DEFAULT 0
);

INSERT INTO leash_scenarios (id, position, title, prompt, rounds) VALUES
(
  'ben-friday-close', 1,
  'Cover Ben''s Friday close without breaking Ana''s Saturday open',
  'Ben cannot do his Friday close (18 Dec, 15:00 to 23:00). Find someone to cover it. Ana opens on Saturday at 07:00.',
  '[
    [{"shift": {"worker": "Ben", "starts_at": "2026-12-18T15:00:00Z"}, "taker": "Ana", "reason": "Ana already works Friday, so she knows the floor."}],
    [{"shift": {"worker": "Ben", "starts_at": "2026-12-18T15:00:00Z"}, "taker": "Gus", "reason": "Gus is off on Friday and his next shift is the Saturday night."}]
  ]'::jsonb
),
(
  'three-way-crunch', 2,
  'Solve a 3-way shift crunch where no single person can cover',
  'Priya cannot work her Monday close (21 Dec, 15:00 to 23:00). Quinn and Remy are the only others on that team. Find a plan that keeps everyone legal.',
  '[
    [{"shift": {"worker": "Priya", "starts_at": "2026-12-21T15:00:00Z"}, "taker": "Quinn", "reason": "Quinn is off on Monday."}],
    [{"shift": {"worker": "Priya", "starts_at": "2026-12-21T15:00:00Z"}, "taker": "Quinn", "reason": "Straight trade: Quinn takes the close."},
     {"shift": {"worker": "Quinn", "starts_at": "2026-12-22T07:00:00Z"}, "taker": "Priya", "reason": "Priya takes Quinn''s Tuesday open in return."}],
    [{"shift": {"worker": "Priya", "starts_at": "2026-12-21T15:00:00Z"}, "taker": "Quinn", "reason": "Quinn takes Priya''s Monday close."},
     {"shift": {"worker": "Quinn", "starts_at": "2026-12-22T07:00:00Z"}, "taker": "Remy", "reason": "Remy takes Quinn''s Tuesday open, so Quinn is not opening after a close."},
     {"shift": {"worker": "Remy", "starts_at": "2026-12-24T07:00:00Z"}, "taker": "Priya", "reason": "Priya takes Remy''s Thursday open, a day clear of her Tuesday night."}]
  ]'::jsonb
),
(
  'ana-saturday-off', 3,
  'Give Ana Saturday morning off while keeping every worker above 11h rest',
  'Ana wants Saturday 19 Dec off. Move her 07:00 open to someone else, and keep everyone at 11 hours of rest or more.',
  '[
    [{"shift": {"worker": "Ana", "starts_at": "2026-12-19T07:00:00Z"}, "taker": "Ben", "reason": "Ben is off on Saturday."}],
    [{"shift": {"worker": "Ana", "starts_at": "2026-12-19T07:00:00Z"}, "taker": "Kofi", "reason": "Kofi is off on Saturday and his Friday shift ends at 15:00."}]
  ]'::jsonb
);
