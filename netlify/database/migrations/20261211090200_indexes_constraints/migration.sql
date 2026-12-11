-- Indexes and constraints, added after the seed so the seed loads fast.

ALTER TABLE shifts ADD CONSTRAINT shifts_end_after_start CHECK (ends_at > starts_at);
ALTER TABLE shifts ADD CONSTRAINT shifts_max_length CHECK (ends_at - starts_at <= interval '16 hours');
ALTER TABLE workers ADD CONSTRAINT workers_name_length CHECK (char_length(name) BETWEEN 1 AND 40);
ALTER TABLE rules ADD CONSTRAINT rules_single_row CHECK (id = 1);
ALTER TABLE rules ADD CONSTRAINT rules_rest_range CHECK (min_rest_hours >= 0 AND min_rest_hours <= 24);
ALTER TABLE swap_requests ADD CONSTRAINT swap_status_valid CHECK (status IN ('pending', 'approved', 'refused'));
ALTER TABLE refusals ADD CONSTRAINT refusal_source_valid CHECK (source IN ('seed', 'live', 'simulation'));

CREATE INDEX shifts_worker_start_idx ON shifts (worker_id, starts_at);
CREATE INDEX shifts_start_idx ON shifts (starts_at);
CREATE INDEX shifts_demo_tag_idx ON shifts (demo_tag) WHERE demo_tag IS NOT NULL;
CREATE INDEX refusals_source_idx ON refusals (source, created_at DESC);
CREATE INDEX refusals_swap_idx ON refusals (swap_request_id);
CREATE INDEX swap_requests_status_idx ON swap_requests (is_seeded, status);
CREATE INDEX rate_limits_window_idx ON rate_limits (window_start);
