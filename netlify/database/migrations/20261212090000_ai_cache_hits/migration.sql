-- Count how often a cached AI answer is reused, so the page can show cache hits next to live AI Gateway calls.
ALTER TABLE ai_cache ADD COLUMN IF NOT EXISTS hits integer NOT NULL DEFAULT 0;
