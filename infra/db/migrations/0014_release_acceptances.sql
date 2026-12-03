-- 0014 Clinical-owner release acceptance (decision D-24; plan docs/superpowers/plans/2026-12-02-release-acceptance.md). Runs as hl_migrator.
-- One acceptance per tenant and release, recorded by a clinical supervisor of that tenant against their own licence credential.
-- Append-only: the runtime role has no UPDATE/DELETE grant, and a trigger refuses both for every role, the owner included.

CREATE TABLE app.release_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  release_id text NOT NULL CHECK (release_id ~ '^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$'),
  accepted_by uuid NOT NULL REFERENCES app.users(id),
  credential_id uuid NOT NULL,
  -- Snapshot of the licence reference at the time of acceptance (the credential row may later expire or be revoked).
  licence_reference text NOT NULL CHECK (length(licence_reference) BETWEEN 1 AND 80),
  statement_version text NOT NULL CHECK (statement_version ~ '^[a-z0-9.-]{1,20}$'),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, credential_id) REFERENCES app.provider_credentials (tenant_id, id),
  UNIQUE (tenant_id, release_id)
);

CREATE FUNCTION app.release_acceptances_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'release acceptances are append-only';
END $$;
CREATE TRIGGER release_acceptances_append_only BEFORE UPDATE OR DELETE ON app.release_acceptances
  FOR EACH ROW EXECUTE FUNCTION app.release_acceptances_append_only();
-- TRUNCATE bypasses row triggers; refuse it too.
CREATE TRIGGER release_acceptances_no_truncate BEFORE TRUNCATE ON app.release_acceptances
  FOR EACH STATEMENT EXECUTE FUNCTION app.release_acceptances_append_only();

ALTER TABLE app.release_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_acceptances FORCE ROW LEVEL SECURITY;
-- Read: the tenant's admins and clinical supervisors (no patient or clinician access; no other tenant).
CREATE POLICY read ON app.release_acceptances FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin', 'clinical_supervisor'));
-- Write: only a clinical supervisor of the tenant, only in their own name.
CREATE POLICY supervisor_insert ON app.release_acceptances FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('clinical_supervisor') AND accepted_by = app.current_user_id());
GRANT SELECT ON app.release_acceptances TO hl_app;
GRANT INSERT (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version) ON app.release_acceptances TO hl_app;
