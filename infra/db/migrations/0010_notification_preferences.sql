-- 0010 F09 notification preferences. Runs as hl_migrator.
-- In-app updates are the transactional record and cannot be switched off; email and SMS are opt-in; reminders are optional.
-- No row = defaults (email off, SMS off, reminders on).

CREATE TABLE app.notification_preferences (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  email boolean NOT NULL DEFAULT false,
  sms boolean NOT NULL DEFAULT false,
  reminders boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
ALTER TABLE app.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.notification_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY own ON app.notification_preferences FOR ALL
  USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
GRANT SELECT, INSERT (tenant_id, user_id, email, sms, reminders), UPDATE (email, sms, reminders, version, updated_at)
  ON app.notification_preferences TO hl_app;

/** Worker read of one recipient's preferences in the current tenant (defaults when unset). Nothing else is exposed. */
CREATE FUNCTION app.notification_preferences_for(p_user_id uuid)
RETURNS TABLE (email boolean, sms boolean, reminders boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(p.email, false), coalesce(p.sms, false), coalesce(p.reminders, true)
  FROM (SELECT 1) one
  LEFT JOIN app.notification_preferences p ON p.tenant_id = app.current_tenant_id() AND p.user_id = p_user_id
  WHERE app.current_tenant_id() IS NOT NULL
$$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.notification_preferences_for(uuid) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.notification_preferences_for(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notification_preferences_for(uuid) TO hl_worker;
GRANT SELECT ON app.notification_preferences TO hl_definer;
