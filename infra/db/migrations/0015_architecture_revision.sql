-- 0015 Architecture revision 2026-12-02, batch 1 (ADR-0016, ADR-0017 in docs/decisions). Runs as hl_migrator. Same behaviour, cheaper or
-- stricter in ways the earlier decisions already required.

-- D-1 (ADR-0016): the chain head was found with `tenant_id IS NOT DISTINCT FROM NEW.tenant_id`, which PostgreSQL cannot use as an index
-- condition, so every audited write scanned and sorted the whole audit table while holding the tenant's chain lock. Two indexable branches
-- give the same result through a backward scan of audit_events_chain (tenant_id, chain_seq) that stops after one row.
DROP TRIGGER audit_chain_link ON app.audit_events;
DROP FUNCTION app.audit_chain_link();
CREATE FUNCTION app.audit_chain_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE last record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit.chain:' || coalesce(NEW.tenant_id::text, '-'), 0));
  IF NEW.tenant_id IS NULL THEN
    SELECT chain_seq, hash INTO last FROM app.audit_events
     WHERE tenant_id IS NULL AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1;
  ELSE
    SELECT chain_seq, hash INTO last FROM app.audit_events
     WHERE tenant_id = NEW.tenant_id AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1;
  END IF;
  NEW.chain_seq := coalesce(last.chain_seq, 0) + 1;
  NEW.prev_hash := last.hash;
  NEW.hash := encode(sha256(convert_to(coalesce(last.hash, '') || '|' || app.audit_canonical(NEW), 'UTF8')), 'hex');
  RETURN NEW;
END $$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.audit_chain_link() OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
CREATE TRIGGER audit_chain_link BEFORE INSERT ON app.audit_events FOR EACH ROW EXECUTE FUNCTION app.audit_chain_link();

-- D-8 (ADR-0017): D-40 says an acceptance cites the acceptor's own verified, in-date medical licence on an approved clinician profile.
-- The API checked that; the database only checked that the credential existed in the tenant. Now the policy checks it too, including that
-- the snapshot reference is the credential's real reference.
DROP POLICY supervisor_insert ON app.release_acceptances;
CREATE POLICY supervisor_insert ON app.release_acceptances FOR INSERT
  WITH CHECK (
    tenant_id = app.current_tenant_id() AND app.has_role('clinical_supervisor') AND accepted_by = app.current_user_id()
    AND EXISTS (
      SELECT 1 FROM app.provider_credentials c JOIN app.providers p ON p.tenant_id = c.tenant_id AND p.id = c.provider_id
      WHERE c.tenant_id = release_acceptances.tenant_id AND c.id = release_acceptances.credential_id
        AND p.user_id = app.current_user_id() AND p.status = 'approved'
        AND c.credential_type = 'medical_license' AND c.status = 'verified'
        AND c.valid_from <= current_date AND (c.valid_until IS NULL OR c.valid_until >= current_date)
        AND c.reference = release_acceptances.licence_reference));

-- D-11 (ADR-0016): indexes for the admin booking list and metrics, foreign-key and policy lookups, and the purge jobs.
CREATE INDEX bookings_tenant_starts ON app.bookings (tenant_id, starts_at DESC, id DESC);
CREATE INDEX booking_status_events_booking ON app.booking_status_events (tenant_id, booking_id);
CREATE INDEX availability_rules_provider ON app.availability_rules (tenant_id, provider_id);
CREATE INDEX sessions_expires ON app.sessions (expires_at);
CREATE INDEX idempotency_keys_created ON app.idempotency_keys (created_at);
