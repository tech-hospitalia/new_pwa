-- 0005: hardening from the independent Phase 2 security review (docs/test-evidence/2026-11-28-phase2.md).

-- (M) Clinical roles are not grantable by tenant admins (only provider/scheduler/billing). Clinical oversight needs a
--     separate approved governance path (Phase 4).
CREATE OR REPLACE FUNCTION app.admin_set_role(p_user_id uuid, p_role app.member_role, p_active boolean, p_correlation text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL OR NOT app.has_role('tenant_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_role NOT IN ('provider', 'scheduler', 'billing') THEN
    RAISE EXCEPTION 'role not grantable by tenant admin' USING ERRCODE = '42501';
  END IF;
  IF p_user_id = app.current_user_id() THEN
    RAISE EXCEPTION 'cannot change own roles' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.memberships WHERE tenant_id = app.current_tenant_id() AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'not a tenant member' USING ERRCODE = 'P0002';
  END IF;
  IF p_active THEN
    INSERT INTO app.memberships (tenant_id, user_id, role, status) VALUES (app.current_tenant_id(), p_user_id, p_role, 'active')
    ON CONFLICT (tenant_id, user_id, role) DO UPDATE SET status = 'active';
  ELSE
    UPDATE app.memberships SET status = 'revoked'
    WHERE tenant_id = app.current_tenant_id() AND user_id = p_user_id AND role = p_role;
  END IF;
  INSERT INTO app.audit_events (tenant_id, actor_user_id, action, resource_type, resource_id, result, correlation_id)
  VALUES (app.current_tenant_id(), app.current_user_id(), CASE WHEN p_active THEN 'role.grant' ELSE 'role.revoke' END,
          'membership', p_user_id::text || ':' || p_role::text, 'allowed', p_correlation);
END $$;

-- (M, defence in depth) Provider row access also requires an ACTIVE provider membership, so revoking the role
--     removes RLS access to assigned bookings and patients immediately.
CREATE OR REPLACE FUNCTION app.current_provider_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.id FROM app.providers p
  WHERE p.tenant_id = app.current_tenant_id() AND p.user_id = app.current_user_id() AND p.status = 'approved'
    AND EXISTS (SELECT 1 FROM app.memberships m WHERE m.tenant_id = p.tenant_id AND m.user_id = p.user_id
                AND m.role = 'provider' AND m.status = 'active')
$$;

-- (M) Status events only for bookings the caller can see (no forging or existence probing of other bookings).
DROP POLICY insert_tenant ON app.booking_status_events;
CREATE POLICY insert_visible ON app.booking_status_events FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id()
  AND EXISTS (SELECT 1 FROM app.bookings b WHERE b.tenant_id = booking_status_events.tenant_id AND b.id = booking_status_events.booking_id));

-- (M) Policy snapshot (cancellation_hours) joins the immutable columns.
CREATE OR REPLACE FUNCTION app.bookings_guard_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.patient_id <> OLD.patient_id OR NEW.provider_id <> OLD.provider_id
     OR NEW.service_id <> OLD.service_id OR NEW.price_minor <> OLD.price_minor OR NEW.tax_minor <> OLD.tax_minor
     OR NEW.currency <> OLD.currency OR NEW.cancellation_hours <> OLD.cancellation_hours
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'booking identity and price/policy snapshot are immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- (M) Column-level UPDATE grants: the runtime role can only change workflow columns. payment_status changes will come
--     only from a verified gateway path when payments are approved.
REVOKE UPDATE ON app.bookings FROM hl_app;
GRANT UPDATE (status, starts_at, ends_at, hold_expires_at, cancel_reason, version, updated_at) ON app.bookings TO hl_app;

-- (L) booking_state also returns version so stale reminders are skipped even if a booking moves back to its old time.
DROP FUNCTION app.booking_state(uuid);
CREATE FUNCTION app.booking_state(p_booking_id uuid)
RETURNS TABLE (status app.booking_status, starts_at timestamptz, patient_user_id uuid, version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.starts_at, p.user_id, b.version
  FROM app.bookings b JOIN app.patients p ON p.tenant_id = b.tenant_id AND p.id = b.patient_id
  WHERE b.tenant_id = app.current_tenant_id() AND b.id = p_booking_id
$$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.booking_state(uuid) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.booking_state(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.booking_state(uuid) TO hl_app;
