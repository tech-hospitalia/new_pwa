-- 0008 F01 tenant configuration drafts, publish and rollback. Runs as hl_migrator.
-- Drafts are written by tenant admins under RLS; publishing is one definer function so the "exactly one published version"
-- invariant and the optimistic check on the currently published version hold under concurrency. Published and archived
-- versions are immutable (rollback = a new version copied from an old one).

ALTER TABLE app.tenant_config_versions ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1);

CREATE FUNCTION app.tenant_config_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.version <> OLD.version OR NEW.created_at <> OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'config versions are immutable: identity cannot change';
  END IF;
  IF OLD.status = 'draft' AND NEW.status IN ('draft', 'published') THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'published' AND NEW.status = 'archived' AND NEW.public_branding = OLD.public_branding
     AND NEW.private_config = OLD.private_config AND NEW.revision = OLD.revision AND NEW.published_at IS NOT DISTINCT FROM OLD.published_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'config versions are immutable once published or archived' USING ERRCODE = 'HL422';
END $$;
CREATE TRIGGER tenant_config_guard BEFORE UPDATE ON app.tenant_config_versions FOR EACH ROW EXECUTE FUNCTION app.tenant_config_guard();

-- Unpublished versions (drafts, history, secret references) are visible to tenant admins only.
DROP POLICY tenant_scope ON app.tenant_config_versions;
CREATE POLICY read ON app.tenant_config_versions FOR SELECT USING (
  tenant_id = app.current_tenant_id() AND (status = 'published' OR app.has_role('tenant_admin')));
CREATE POLICY admin_insert_draft ON app.tenant_config_versions FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin') AND status = 'draft' AND created_by = app.current_user_id());
CREATE POLICY admin_update_draft ON app.tenant_config_versions FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin') AND status = 'draft')
  WITH CHECK (tenant_id = app.current_tenant_id() AND status = 'draft');

/**
 * Publishes a draft of the caller's tenant. HL409 = the published version moved since the caller looked (stale);
 * HL422 = not a draft; P0002 = not found in this tenant (indistinguishable from another tenant's id).
 */
CREATE FUNCTION app.publish_config(p_id uuid, p_expected_published_version integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t uuid := app.current_tenant_id();
  cur record;
  target record;
BEGIN
  IF t IS NULL OR NOT app.has_role('tenant_admin') THEN
    RAISE EXCEPTION 'not authorised' USING ERRCODE = '42501';
  END IF;
  -- Serialise publishes per tenant.
  PERFORM pg_advisory_xact_lock(hashtextextended('config.publish:' || t::text, 0));
  SELECT id, version INTO cur FROM app.tenant_config_versions WHERE tenant_id = t AND status = 'published' FOR UPDATE;
  SELECT id, version, status INTO target FROM app.tenant_config_versions WHERE tenant_id = t AND id = p_id FOR UPDATE;
  IF target.id IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF cur.version IS DISTINCT FROM p_expected_published_version THEN
    RAISE EXCEPTION 'published version changed' USING ERRCODE = 'HL409';
  END IF;
  IF target.status <> 'draft' THEN
    RAISE EXCEPTION 'only drafts can be published' USING ERRCODE = 'HL422';
  END IF;
  IF cur.id IS NOT NULL THEN
    UPDATE app.tenant_config_versions SET status = 'archived' WHERE id = cur.id;
  END IF;
  UPDATE app.tenant_config_versions SET status = 'published', published_at = now() WHERE id = target.id;
  RETURN target.version;
END $$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.publish_config(uuid, integer) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.publish_config(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.publish_config(uuid, integer) TO hl_app;

GRANT SELECT, UPDATE ON app.tenant_config_versions TO hl_definer;
GRANT INSERT (tenant_id, version, public_branding, private_config, created_by) ON app.tenant_config_versions TO hl_app;
GRANT UPDATE (public_branding, private_config, revision) ON app.tenant_config_versions TO hl_app;
