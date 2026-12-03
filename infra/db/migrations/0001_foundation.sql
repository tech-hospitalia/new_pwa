-- 0001 foundation: tenants, domains, config versions, identities, memberships, patients, sessions, auth requests, audit.
-- Runs as hl_migrator. All tenant-owned tables: tenant_id NOT NULL, ENABLE + FORCE RLS.

CREATE SCHEMA app AUTHORIZATION hl_migrator;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO hl_app, hl_definer;

-- Context helpers. Missing/empty setting => NULL => policies match nothing.
CREATE FUNCTION app.current_tenant_id() RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE FUNCTION app.current_user_id() RETURNS uuid LANGUAGE sql STABLE
SET search_path = pg_catalog AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE TYPE app.tenant_status AS ENUM ('provisioning', 'active', 'suspended');
CREATE TYPE app.domain_status AS ENUM ('pending', 'verified', 'revoked');
CREATE TYPE app.config_status AS ENUM ('draft', 'published', 'archived');
CREATE TYPE app.member_role AS ENUM ('patient', 'provider', 'scheduler', 'billing', 'tenant_admin', 'clinical_supervisor', 'auditor');
CREATE TYPE app.member_status AS ENUM ('active', 'suspended', 'revoked');

CREATE TABLE app.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  status app.tenant_status NOT NULL DEFAULT 'provisioning',
  country char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  timezone text NOT NULL,
  data_region text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.tenant_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  hostname text NOT NULL UNIQUE CHECK (hostname = lower(hostname) AND hostname ~ '^[a-z0-9.-]{1,253}$'),
  status app.domain_status NOT NULL DEFAULT 'pending',
  verification_token_hash text,
  verified_at timestamptz,
  tls_verified_at timestamptz,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (status <> 'verified' OR verified_at IS NOT NULL)
);
CREATE UNIQUE INDEX tenant_domains_one_primary ON app.tenant_domains (tenant_id) WHERE is_primary;

CREATE TABLE app.tenant_config_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  version integer NOT NULL CHECK (version > 0),
  status app.config_status NOT NULL DEFAULT 'draft',
  public_branding jsonb NOT NULL,
  private_config jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (tenant_id, version),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX tenant_config_one_published ON app.tenant_config_versions (tenant_id) WHERE status = 'published';

-- Global identities. No PHI. Authorization comes from memberships only.
CREATE TABLE app.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_issuer text NOT NULL,
  idp_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idp_issuer, idp_subject)
);

CREATE TABLE app.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  role app.member_role NOT NULL,
  status app.member_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, role),
  UNIQUE (tenant_id, id)
);

CREATE TABLE app.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  given_name text NOT NULL CHECK (length(given_name) BETWEEN 1 AND 100),
  family_name text NOT NULL CHECK (length(family_name) BETWEEN 1 AND 100),
  preferred_locale text NOT NULL DEFAULT 'ar' CHECK (preferred_locale IN ('ar', 'en')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, id)
);

CREATE TABLE app.auth_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  state_hash text NOT NULL UNIQUE,
  nonce text NOT NULL,
  code_verifier text NOT NULL,
  redirect_uri text NOT NULL,
  return_to text NOT NULL CHECK (return_to ~ '^/[^/\\]'  OR return_to = '/'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE app.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  token_hash text NOT NULL UNIQUE,
  csrf_token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON app.sessions (tenant_id, user_id);

-- Append-only audit. No clinical content. tenant_id nullable only for platform-scope events (e.g. unknown host).
CREATE TABLE app.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid REFERENCES app.tenants(id),
  actor_user_id uuid,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  purpose text,
  result text NOT NULL CHECK (result IN ('allowed', 'denied', 'error')),
  correlation_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION app.reject_mutation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$ BEGIN RAISE EXCEPTION 'audit_events is append-only'; END $$;
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON app.audit_events
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON app.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- ---------- Row level security ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenants','tenant_domains','tenant_config_versions','users','memberships','patients',
                           'auth_requests','sessions','audit_events'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

CREATE POLICY tenant_self ON app.tenants FOR SELECT USING (id = app.current_tenant_id());

CREATE POLICY tenant_scope ON app.tenant_domains FOR SELECT USING (tenant_id = app.current_tenant_id());
CREATE POLICY tenant_scope ON app.tenant_config_versions FOR SELECT USING (tenant_id = app.current_tenant_id());

-- Users: a row is visible to itself, or when it is a member of the current tenant.
CREATE POLICY user_visible ON app.users FOR SELECT USING (
  id = app.current_user_id()
  OR EXISTS (SELECT 1 FROM app.memberships m WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant_id())
);

CREATE POLICY tenant_read ON app.memberships FOR SELECT USING (tenant_id = app.current_tenant_id());
-- Self-enrolment is limited to the patient role for the current user. Other roles: audited admin path (Phase 2).
CREATE POLICY self_enrol_patient ON app.memberships FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND role = 'patient' AND status = 'active'
);

-- Patients: own record only in Phase 1. Care-relationship access for providers arrives with bookings (Phase 2).
CREATE POLICY patient_self ON app.patients FOR ALL
  USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());

CREATE POLICY tenant_scope ON app.auth_requests FOR ALL
  USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());

-- Session lookup happens under tenant context (from verified host) before the user is known.
CREATE POLICY tenant_scope ON app.sessions FOR SELECT USING (tenant_id = app.current_tenant_id());
CREATE POLICY own_insert ON app.sessions FOR INSERT
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
CREATE POLICY own_update ON app.sessions FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());

CREATE POLICY audit_insert ON app.audit_events FOR INSERT WITH CHECK (
  tenant_id IS NOT DISTINCT FROM app.current_tenant_id()
);
-- No SELECT policy for hl_app: audit reading goes through the auditor path (later phase).

-- ---------- SECURITY DEFINER functions (the only RLS bypass) ----------
CREATE FUNCTION app.resolve_tenant_by_host(p_host text)
RETURNS TABLE (tenant_id uuid, tenant_status app.tenant_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.id, t.status
  FROM app.tenant_domains d JOIN app.tenants t ON t.id = d.tenant_id
  WHERE d.hostname = lower(p_host) AND d.status = 'verified'
$$;

CREATE FUNCTION app.upsert_user_identity(p_issuer text, p_subject text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_id uuid;
BEGIN
  IF p_issuer IS NULL OR p_subject IS NULL OR length(p_issuer) = 0 OR length(p_subject) = 0 THEN
    RAISE EXCEPTION 'invalid identity';
  END IF;
  INSERT INTO app.users (idp_issuer, idp_subject) VALUES (p_issuer, p_subject)
  ON CONFLICT (idp_issuer, idp_subject) DO NOTHING;
  SELECT id INTO v_id FROM app.users WHERE idp_issuer = p_issuer AND idp_subject = p_subject;
  RETURN v_id;
END $$;

-- New owner needs CREATE on the schema only for the transfer; revoked immediately afterwards.
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.resolve_tenant_by_host(text) OWNER TO hl_definer;
ALTER FUNCTION app.upsert_user_identity(text, text) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.resolve_tenant_by_host(text), app.upsert_user_identity(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_tenant_by_host(text), app.upsert_user_identity(text, text) TO hl_app;

GRANT SELECT ON app.tenants, app.tenant_domains TO hl_definer;
GRANT SELECT, INSERT ON app.users TO hl_definer;

-- ---------- Runtime grants (DML only, least privilege) ----------
GRANT SELECT ON app.tenants, app.tenant_domains, app.tenant_config_versions, app.users TO hl_app;
GRANT SELECT, INSERT ON app.memberships TO hl_app;
GRANT SELECT, INSERT, UPDATE ON app.patients TO hl_app;
GRANT SELECT, INSERT, UPDATE ON app.auth_requests TO hl_app;
GRANT SELECT, INSERT, UPDATE (last_seen_at, revoked_at) ON app.sessions TO hl_app;
GRANT INSERT ON app.audit_events TO hl_app;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_user_id() TO hl_app, hl_definer;
