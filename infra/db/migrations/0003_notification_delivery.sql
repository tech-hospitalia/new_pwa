-- 0003: notification delivery through a narrow definer function.
-- Reason: INSERT ... ON CONFLICT checks the SELECT policy against the new row; the outbox worker has no user context,
-- and widening the read policy to "no user" would expose notifications to anonymous tenant-scoped requests.

DROP POLICY worker_insert ON app.notifications;

CREATE FUNCTION app.deliver_notification(
  p_user_id uuid, p_booking_id uuid, p_template text, p_channel app.notification_channel,
  p_status app.notification_status, p_reason text, p_dedupe text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  -- Recipient must belong to the current tenant; the booking (if any) must be the recipient's booking in this tenant.
  IF NOT EXISTS (SELECT 1 FROM app.memberships WHERE tenant_id = app.current_tenant_id() AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'recipient not in tenant' USING ERRCODE = '42501';
  END IF;
  IF p_booking_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app.bookings b JOIN app.patients p ON p.tenant_id = b.tenant_id AND p.id = b.patient_id
    WHERE b.tenant_id = app.current_tenant_id() AND b.id = p_booking_id AND p.user_id = p_user_id) THEN
    RAISE EXCEPTION 'booking/recipient mismatch' USING ERRCODE = '42501';
  END IF;
  INSERT INTO app.notifications (tenant_id, user_id, booking_id, template_key, channel, status, status_reason, dedupe_key)
  VALUES (app.current_tenant_id(), p_user_id, p_booking_id, p_template, p_channel, p_status, p_reason, p_dedupe)
  ON CONFLICT (tenant_id, dedupe_key) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.deliver_notification(uuid, uuid, text, app.notification_channel, app.notification_status, text, text) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.deliver_notification(uuid, uuid, text, app.notification_channel, app.notification_status, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.deliver_notification(uuid, uuid, text, app.notification_channel, app.notification_status, text, text) TO hl_app;
GRANT SELECT, INSERT ON app.notifications TO hl_definer;
-- Runtime role no longer inserts notifications directly.
REVOKE INSERT ON app.notifications FROM hl_app;
