-- 0011 F10 data-subject requests and retention. Runs as hl_migrator.
-- Erasure is tracked here; executing it is a manual, counsel-reviewed step because clinical records have legal retention
-- duties (EG Law 151/2020, SA PDPL and health-sector rules — to be confirmed by counsel). No free text: no PHI in requests.

CREATE TYPE app.privacy_request_kind AS ENUM ('erasure');
CREATE TYPE app.privacy_request_status AS ENUM ('received', 'acknowledged', 'closed');
CREATE TYPE app.privacy_request_resolution AS ENUM ('completed', 'completed_with_retention_exceptions', 'declined_legal_retention', 'withdrawn');

CREATE TABLE app.privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  kind app.privacy_request_kind NOT NULL,
  status app.privacy_request_status NOT NULL DEFAULT 'received',
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES app.users(id),
  closed_at timestamptz,
  closed_by uuid REFERENCES app.users(id),
  resolution app.privacy_request_resolution,
  version integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND resolution IS NOT NULL))
);
CREATE UNIQUE INDEX privacy_requests_one_open ON app.privacy_requests (tenant_id, user_id, kind) WHERE status <> 'closed';

CREATE FUNCTION app.privacy_requests_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'privacy requests are immutable: identity cannot change';
  END IF;
  IF OLD.status = 'closed' OR (OLD.status = 'acknowledged' AND NEW.status = 'received') THEN
    RAISE EXCEPTION 'invalid privacy request transition' USING ERRCODE = 'HL422';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER privacy_requests_guard BEFORE UPDATE ON app.privacy_requests FOR EACH ROW EXECUTE FUNCTION app.privacy_requests_guard();

ALTER TABLE app.privacy_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.privacy_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY read ON app.privacy_requests FOR SELECT USING (
  tenant_id = app.current_tenant_id() AND (user_id = app.current_user_id() OR app.has_role('tenant_admin')));
CREATE POLICY own_insert ON app.privacy_requests FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND status = 'received');
CREATE POLICY admin_update ON app.privacy_requests FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
GRANT SELECT, INSERT (tenant_id, user_id, kind) ON app.privacy_requests TO hl_app;
GRANT UPDATE (status, acknowledged_at, acknowledged_by, closed_at, closed_by, resolution, version) ON app.privacy_requests TO hl_app;

/**
 * Retention job (worker identity only). Purges operational data past its window:
 * sessions expired or revoked > 1 day ago; idempotency keys > 24 h; in-app/suppressed notification records > 180 days
 * (proposed window, counsel to confirm). Clinical, consent, booking and audit records are never touched here.
 */
CREATE FUNCTION app.retention_purge()
RETURNS TABLE (sessions integer, idempotency_keys integer, notifications integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE s integer; k integer; n integer;
BEGIN
  DELETE FROM app.sessions WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '1 day';
  GET DIAGNOSTICS s = ROW_COUNT;
  DELETE FROM app.idempotency_keys WHERE created_at < now() - interval '24 hours';
  GET DIAGNOSTICS k = ROW_COUNT;
  DELETE FROM app.notifications WHERE created_at < now() - interval '180 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN QUERY SELECT s, k, n;
END $$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.retention_purge() OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.retention_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.retention_purge() TO hl_worker;
GRANT DELETE ON app.sessions, app.idempotency_keys, app.notifications TO hl_definer;
GRANT SELECT ON app.sessions, app.idempotency_keys TO hl_definer;
