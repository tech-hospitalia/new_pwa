-- 0012 R-08 tamper-evident audit. Runs as hl_migrator.
-- Each tenant (and the platform scope, tenant_id NULL) has its own chain: chain_seq is assigned under a per-chain
-- transaction lock; hash = SHA-256(prev_hash | canonical row). Verification walks each chain by chain_seq.
-- Limit: someone holding owner rights can rewrite a whole chain; anchoring chain heads in restricted storage is the
-- remaining R-08 step (runbook), not done here.

ALTER TABLE app.audit_events ADD COLUMN chain_seq bigint, ADD COLUMN prev_hash text, ADD COLUMN hash text;

CREATE FUNCTION app.audit_canonical(e app.audit_events) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
  SELECT concat_ws('|', coalesce(e.tenant_id::text, '-'), e.chain_seq::text, coalesce(e.actor_user_id::text, '-'), e.action, e.resource_type,
                   coalesce(e.resource_id, '-'), coalesce(e.purpose, '-'), e.result, e.correlation_id,
                   to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
$$;

CREATE FUNCTION app.audit_chain_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE last record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit.chain:' || coalesce(NEW.tenant_id::text, '-'), 0));
  SELECT chain_seq, hash INTO last FROM app.audit_events
   WHERE tenant_id IS NOT DISTINCT FROM NEW.tenant_id AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1;
  NEW.chain_seq := coalesce(last.chain_seq, 0) + 1;
  NEW.prev_hash := last.hash;
  NEW.hash := encode(sha256(convert_to(coalesce(last.hash, '') || '|' || app.audit_canonical(NEW), 'UTF8')), 'hex');
  RETURN NEW;
END $$;

-- Backfill existing rows in id order per chain (append-only trigger paused by the owner inside this migration only).
ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_append_only;
DO $$
DECLARE r app.audit_events; prev text; cur_tenant text := '#'; seq bigint := 0;
BEGIN
  FOR r IN SELECT * FROM app.audit_events ORDER BY tenant_id NULLS FIRST, id LOOP
    IF coalesce(r.tenant_id::text, '-') <> cur_tenant THEN
      cur_tenant := coalesce(r.tenant_id::text, '-'); prev := NULL; seq := 0;
    END IF;
    seq := seq + 1;
    r.chain_seq := seq;
    r.prev_hash := prev;
    r.hash := encode(sha256(convert_to(coalesce(prev, '') || '|' || app.audit_canonical(r), 'UTF8')), 'hex');
    UPDATE app.audit_events SET chain_seq = r.chain_seq, prev_hash = r.prev_hash, hash = r.hash WHERE id = r.id;
    prev := r.hash;
  END LOOP;
END $$;
ALTER TABLE app.audit_events ENABLE TRIGGER audit_events_append_only;

ALTER TABLE app.audit_events ALTER COLUMN chain_seq SET NOT NULL, ALTER COLUMN hash SET NOT NULL;
CREATE UNIQUE INDEX audit_events_chain ON app.audit_events (tenant_id, chain_seq) NULLS NOT DISTINCT;
CREATE TRIGGER audit_chain_link BEFORE INSERT ON app.audit_events FOR EACH ROW EXECUTE FUNCTION app.audit_chain_link();

/** First broken row per chain (content changed, row removed or link altered). Empty result = every chain intact. */
CREATE FUNCTION app.verify_audit_chain() RETURNS TABLE (tenant_id uuid, broken_id bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE r app.audit_events; prev text; cur_tenant text := '#'; expected_seq bigint; found_broken boolean := false;
BEGIN
  FOR r IN SELECT * FROM app.audit_events ORDER BY app.audit_events.tenant_id NULLS FIRST, chain_seq LOOP
    IF coalesce(r.tenant_id::text, '-') <> cur_tenant THEN
      cur_tenant := coalesce(r.tenant_id::text, '-'); prev := NULL; expected_seq := 1; found_broken := false;
    END IF;
    IF NOT found_broken AND (r.chain_seq <> expected_seq OR r.prev_hash IS DISTINCT FROM prev
        OR r.hash <> encode(sha256(convert_to(coalesce(prev, '') || '|' || app.audit_canonical(r), 'UTF8')), 'hex')) THEN
      tenant_id := r.tenant_id; broken_id := r.id; found_broken := true;
      RETURN NEXT;
    END IF;
    prev := r.hash;
    expected_seq := r.chain_seq + 1;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION app.verify_audit_chain() FROM PUBLIC;

GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.audit_chain_link() OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
GRANT SELECT ON app.audit_events TO hl_definer;
GRANT EXECUTE ON FUNCTION app.audit_canonical(app.audit_events) TO hl_definer;
