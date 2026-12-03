-- 0006: separate database identity for the outbox worker (risk R-20, security review LOW).
-- The request-serving role hl_app can no longer call cross-tenant worker functions; hl_worker (created by the
-- superuser bootstrap) gets exactly what the worker needs. Neither role bypasses RLS.

-- Request path: expiring holds is allowed only within the caller's tenant context.
CREATE OR REPLACE FUNCTION app.expire_stale_holds() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  WITH x AS (
    UPDATE app.bookings SET status = 'expired', updated_at = now(), version = version + 1
    WHERE status = 'slot_held' AND hold_expires_at <= now() AND tenant_id = app.current_tenant_id()
    RETURNING id, tenant_id),
  e AS (
    INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, reason)
    SELECT tenant_id, id, 'slot_held', 'expired', 'hold_expired' FROM x RETURNING 1)
  SELECT count(*) INTO n FROM e;
  RETURN n;
END $$;

-- Worker path: all tenants (no request context exists).
CREATE FUNCTION app.expire_stale_holds_all() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  WITH x AS (
    UPDATE app.bookings SET status = 'expired', updated_at = now(), version = version + 1
    WHERE status = 'slot_held' AND hold_expires_at <= now()
    RETURNING id, tenant_id),
  e AS (
    INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, reason)
    SELECT tenant_id, id, 'slot_held', 'expired', 'hold_expired' FROM x RETURNING 1)
  SELECT count(*) INTO n FROM e;
  RETURN n;
END $$;

GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.expire_stale_holds_all() OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.expire_stale_holds_all() FROM PUBLIC;

-- Worker-only functions: removed from the request role, granted to the worker role.
REVOKE EXECUTE ON FUNCTION app.claim_outbox(integer, integer), app.booking_state(uuid),
  app.deliver_notification(uuid, uuid, text, app.notification_channel, app.notification_status, text, text) FROM hl_app;

GRANT USAGE ON SCHEMA app TO hl_worker;
GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_user_id() TO hl_worker;
GRANT EXECUTE ON FUNCTION app.claim_outbox(integer, integer), app.booking_state(uuid), app.expire_stale_holds_all(),
  app.deliver_notification(uuid, uuid, text, app.notification_channel, app.notification_status, text, text) TO hl_worker;
-- Processing marks rows under the tenant RLS policy of outbox_events (FOR UPDATE needs UPDATE privilege).
GRANT SELECT, UPDATE (processed_at, locked_until, last_error, available_at, dead_at) ON app.outbox_events TO hl_worker;

-- Request role only writes events inside the business transaction.
REVOKE SELECT, UPDATE ON app.outbox_events FROM hl_app;
