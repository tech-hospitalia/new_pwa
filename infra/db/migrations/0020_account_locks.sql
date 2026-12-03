-- 0020 ADR-0015 slice 2 (D-60 R15, advisor 2026-12-03): durable per-account sign-in lock. Runs as hl_migrator.
-- Password and one-time-code failures happen at the IdP. The API sees completed IdP sign-ins only; when one account completes more than
-- the configured number on a tenant inside the window, the account is locked on that tenant. The lock lives here (durable, tenant-scoped,
-- audited), not in the rate-limit store, so a store failover cannot silently lift it. It ends at expires_at (NULL = until unlocked) or when
-- a tenant admin unlocks it after a fresh sign-in (step-up, enforced and audited by the API).

CREATE TABLE app.account_locks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  reason text NOT NULL CHECK (reason IN ('sign_in_rate')),
  locked_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  unlocked_at timestamptz,
  unlocked_by uuid REFERENCES app.users(id),
  CHECK ((unlocked_at IS NULL) = (unlocked_by IS NULL)),
  CHECK (expires_at IS NULL OR expires_at > locked_at)
);
-- At most one open lock per account and tenant (an expired, never-unlocked lock is reused by the next lock).
CREATE UNIQUE INDEX account_locks_open ON app.account_locks (tenant_id, user_id) WHERE unlocked_at IS NULL;

ALTER TABLE app.account_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.account_locks FORCE ROW LEVEL SECURITY;
-- The runtime role sees and unlocks only as a tenant admin of the same tenant, and only in its own name. Sign-in (no actor yet) goes through
-- the two definer functions below, never through these policies.
CREATE POLICY admin_read ON app.account_locks FOR SELECT
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_unlock ON app.account_locks FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin') AND unlocked_at IS NULL)
  WITH CHECK (tenant_id = app.current_tenant_id() AND unlocked_by = app.current_user_id());
GRANT SELECT ON app.account_locks TO hl_app;
GRANT UPDATE (unlocked_at, unlocked_by) ON app.account_locks TO hl_app;

-- Is this account locked on the request's tenant now? Tenant from the transaction context only.
CREATE FUNCTION app.account_lock_active(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM app.account_locks l
                  WHERE l.tenant_id = app.current_tenant_id() AND l.user_id = p_user AND l.unlocked_at IS NULL
                    AND (l.expires_at IS NULL OR l.expires_at > now()));
END $$;

-- Lock the account on the request's tenant (idempotent: an open lock, expired or not, is renewed). p_minutes 0 = until unlocked.
CREATE FUNCTION app.lock_account(p_user uuid, p_minutes integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  IF p_minutes IS NULL OR p_minutes < 0 OR p_minutes > 10080 THEN
    RAISE EXCEPTION 'invalid lock duration' USING ERRCODE = '22023';
  END IF;
  INSERT INTO app.account_locks (tenant_id, user_id, reason, expires_at)
  VALUES (app.current_tenant_id(), p_user, 'sign_in_rate', CASE WHEN p_minutes = 0 THEN NULL ELSE now() + make_interval(mins => p_minutes) END)
  ON CONFLICT (tenant_id, user_id) WHERE unlocked_at IS NULL
  DO UPDATE SET locked_at = now(), expires_at = EXCLUDED.expires_at;
END $$;

GRANT SELECT, INSERT, UPDATE (locked_at, expires_at) ON app.account_locks TO hl_definer;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.account_lock_active(uuid) OWNER TO hl_definer;
ALTER FUNCTION app.lock_account(uuid, integer) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.account_lock_active(uuid), app.lock_account(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.account_lock_active(uuid), app.lock_account(uuid, integer) TO hl_app;
