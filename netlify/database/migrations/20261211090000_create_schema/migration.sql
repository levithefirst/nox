-- Nox schema: the shared schedule, the rest rule, swaps, refusals and AI guardrail tables.
-- Times are stored as timestamptz so shifts that cross midnight subtract correctly.

CREATE TABLE workers (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  is_seeded     boolean NOT NULL DEFAULT false,
  is_simulation boolean NOT NULL DEFAULT false
);

CREATE TABLE shifts (
  id            serial PRIMARY KEY,
  worker_id     integer NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL,
  label         text NOT NULL DEFAULT '',
  is_seeded     boolean NOT NULL DEFAULT false,
  is_simulation boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1,
  demo_tag      text
);

CREATE TABLE rules (
  id             integer PRIMARY KEY DEFAULT 1,
  min_rest_hours numeric(4,1) NOT NULL DEFAULT 11,
  source_label   text NOT NULL DEFAULT 'UK daily rest rule: 11 hours between shifts',
  source_url     text NOT NULL DEFAULT 'https://wagepilot.co.uk/blog/11-hour-rest-rule-uk'
);

CREATE TABLE swap_requests (
  id            serial PRIMARY KEY,
  shift_a_id    integer REFERENCES shifts(id) ON DELETE SET NULL,
  shift_b_id    integer REFERENCES shifts(id) ON DELETE SET NULL,
  giver_id      integer REFERENCES workers(id) ON DELETE SET NULL,
  taker_id      integer REFERENCES workers(id) ON DELETE SET NULL,
  requested_by  integer REFERENCES workers(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'pending',
  reason        text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  is_seeded     boolean NOT NULL DEFAULT false,
  is_simulation boolean NOT NULL DEFAULT false
);

CREATE TABLE refusals (
  id               serial PRIMARY KEY,
  swap_request_id  integer REFERENCES swap_requests(id) ON DELETE CASCADE,
  worker_id        integer REFERENCES workers(id) ON DELETE SET NULL,
  worker_name      text NOT NULL DEFAULT '',
  prev_shift_end   timestamptz NOT NULL,
  next_shift_start timestamptz NOT NULL,
  rest_hours       numeric(6,2) NOT NULL,
  rule_hours       numeric(4,1) NOT NULL,
  sql_text         text NOT NULL,
  sql_params       jsonb NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  source           text NOT NULL
);

CREATE TABLE ai_cache (
  input_sha256 text PRIMARY KEY,
  model        text NOT NULL,
  result       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage (
  day   date PRIMARY KEY,
  calls integer NOT NULL DEFAULT 0
);

CREATE TABLE rate_limits (
  ip_hash      text NOT NULL,
  bucket       text NOT NULL DEFAULT 'ai',
  window_start timestamptz NOT NULL,
  calls        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, bucket, window_start)
);

-- The rest check. One query, used by every swap, the finder, the import confirm step and the seed.
-- moves: [{"shift_id": 12, "to_worker": 3}, ...] describes who works which shift after the swap.
-- It returns every rest gap that the swap touches, for both workers, in the schedule as it would be.
CREATE FUNCTION nox_check_swap(moves jsonb, rule_hours numeric)
RETURNS TABLE (
  worker_id        integer,
  worker_name      text,
  prev_shift_id    integer,
  next_shift_id    integer,
  prev_shift_end   timestamptz,
  next_shift_start timestamptz,
  rest_hours       numeric,
  rule_hours_used  numeric,
  too_short        boolean,
  overlap          boolean
)
LANGUAGE sql STABLE
AS $fn$
  WITH requested AS (
    SELECT (m->>'shift_id')::int AS shift_id, (m->>'to_worker')::int AS to_worker
    FROM jsonb_array_elements(moves) AS m
  ),
  moved AS (
    SELECT s.id, s.worker_id AS from_worker, r.to_worker, s.starts_at, s.ends_at
    FROM shifts s JOIN requested r ON r.shift_id = s.id
  ),
  affected AS (
    SELECT from_worker AS wid FROM moved
    UNION
    SELECT to_worker FROM moved
  ),
  after_swap AS (
    SELECT s.id,
           COALESCE(mv.to_worker, s.worker_id) AS wid,
           s.starts_at, s.ends_at,
           (mv.id IS NOT NULL) AS is_moved
    FROM shifts s
    LEFT JOIN moved mv ON mv.id = s.id
    WHERE COALESCE(mv.to_worker, s.worker_id) IN (SELECT wid FROM affected)
  ),
  gaps AS (
    SELECT wid,
           LAG(id)       OVER w AS prev_id,
           id                    AS next_id,
           LAG(ends_at)  OVER w AS prev_end,
           starts_at             AS next_start,
           LAG(is_moved) OVER w AS prev_moved,
           is_moved              AS next_moved
    FROM after_swap
    WINDOW w AS (PARTITION BY wid ORDER BY starts_at, id)
  )
  SELECT g.wid,
         wk.name,
         g.prev_id,
         g.next_id,
         g.prev_end,
         g.next_start,
         round((EXTRACT(EPOCH FROM (g.next_start - g.prev_end)) / 3600.0)::numeric, 2),
         rule_hours,
         (EXTRACT(EPOCH FROM (g.next_start - g.prev_end)) / 3600.0) < rule_hours,
         g.next_start < g.prev_end
  FROM gaps g
  JOIN workers wk ON wk.id = g.wid
  WHERE g.prev_end IS NOT NULL
    AND (
      g.prev_moved OR g.next_moved
      -- the giver: the gap that now spans the shift they handed over
      OR EXISTS (
        SELECT 1 FROM moved mv
        WHERE mv.from_worker = g.wid AND mv.to_worker <> g.wid
          AND g.prev_end <= mv.starts_at AND g.next_start >= mv.ends_at
      )
    )
  ORDER BY 7 ASC, g.wid;
$fn$;
