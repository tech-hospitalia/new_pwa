-- 0018 V-02 (2026-12-02): when the person last authenticated at the IdP (the ID token's auth_time), recorded on the session. Step-up
-- (D-24/D-39) uses it; sessions without it (an IdP that did not report auth_time, or sessions created before this migration) fall back to
-- their creation time. Runs as hl_migrator. Nullable, no backfill: created_at already is the fallback.
ALTER TABLE app.sessions ADD COLUMN authenticated_at timestamptz;
