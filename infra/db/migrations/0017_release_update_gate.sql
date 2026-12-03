-- 0017 D-47 (D-43 (b), advisor decision 2026-12-02): a release acceptance also gates PWA updates. Runs as hl_migrator.
-- The patient app asks, without a session, whether its tenant's clinical owner has accepted the release under review. The acceptance
-- table stays readable only by tenant admins and clinical supervisors (RLS); this definer function answers that one yes/no question for
-- the request's own tenant and nothing else (no release ids, no names, no dates).
CREATE FUNCTION app.release_update_allowed(p_release text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM app.release_acceptances a WHERE a.tenant_id = app.current_tenant_id() AND a.release_id = p_release);
END $$;
-- The definer reads acceptances for this one check (it is not granted any write).
GRANT SELECT ON app.release_acceptances TO hl_definer;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.release_update_allowed(text) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.release_update_allowed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_update_allowed(text) TO hl_app;
