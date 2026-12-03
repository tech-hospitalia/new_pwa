-- 0019 D-50 (ADR-0013 §4, advisor decision 2026-12-02): session rotation on sign-in. Runs as hl_migrator.
-- When a browser signs in again, the session it still presents is retired, whoever it belonged to (a shared hospital workstation). The
-- application role may only update its own user's sessions (RLS own_update), so this definer function retires exactly one session: the one
-- whose token hash the browser presented, on the request's own tenant and surface, and only if it is not already revoked. It returns nothing.
CREATE FUNCTION app.retire_presented_session(p_token_hash text, p_surface app.app_surface) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  UPDATE app.sessions s SET revoked_at = now()
   WHERE s.token_hash = p_token_hash AND s.tenant_id = app.current_tenant_id() AND s.surface = p_surface AND s.revoked_at IS NULL;
END $$;
-- The definer may set revoked_at only (it already reads sessions for retention, 0011).
GRANT UPDATE (revoked_at) ON app.sessions TO hl_definer;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.retire_presented_session(text, app.app_surface) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.retire_presented_session(text, app.app_surface) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.retire_presented_session(text, app.app_surface) TO hl_app;
