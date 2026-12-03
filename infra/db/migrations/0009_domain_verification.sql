-- 0009 F01 domain verification. Runs as hl_migrator.
-- Tenant admins may claim a hostname (pending, never resolves). Ownership is proven by a DNS TXT record whose value hashes
-- to the stored SHA-256; only the definer functions can change a domain's status. TLS readiness stays a platform step.

CREATE POLICY admin_claim ON app.tenant_domains FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin')
  AND status = 'pending' AND NOT is_primary AND verification_token_hash ~ '^[0-9a-f]{64}$');

/** True when one of the DNS TXT values hashes to the stored token hash; then the pending domain becomes verified. */
CREATE FUNCTION app.verify_domain(p_id uuid, p_txt_values text[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t uuid := app.current_tenant_id();
  d record;
BEGIN
  IF t IS NULL OR NOT app.has_role('tenant_admin') THEN
    RAISE EXCEPTION 'not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT id, status, verification_token_hash INTO d FROM app.tenant_domains WHERE id = p_id AND tenant_id = t FOR UPDATE;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.status <> 'pending' THEN
    RAISE EXCEPTION 'only pending domains can be verified' USING ERRCODE = 'HL422';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(coalesce(p_txt_values, '{}')) v
                 WHERE encode(sha256(convert_to(v, 'UTF8')), 'hex') = d.verification_token_hash) THEN
    RETURN false;
  END IF;
  UPDATE app.tenant_domains SET status = 'verified', verified_at = now(), verification_token_hash = NULL WHERE id = d.id;
  RETURN true;
END $$;

/** Revokes a non-primary domain of the caller's tenant; it stops resolving immediately. Primary domains are kept (no lockout). */
CREATE FUNCTION app.revoke_domain(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  t uuid := app.current_tenant_id();
  d record;
BEGIN
  IF t IS NULL OR NOT app.has_role('tenant_admin') THEN
    RAISE EXCEPTION 'not authorised' USING ERRCODE = '42501';
  END IF;
  SELECT id, status, is_primary INTO d FROM app.tenant_domains WHERE id = p_id AND tenant_id = t FOR UPDATE;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.is_primary OR d.status = 'revoked' THEN
    RAISE EXCEPTION 'cannot revoke this domain' USING ERRCODE = 'HL422';
  END IF;
  UPDATE app.tenant_domains SET status = 'revoked', verification_token_hash = NULL WHERE id = d.id;
END $$;

GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.verify_domain(uuid, text[]) OWNER TO hl_definer;
ALTER FUNCTION app.revoke_domain(uuid) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.verify_domain(uuid, text[]), app.revoke_domain(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.verify_domain(uuid, text[]), app.revoke_domain(uuid) TO hl_app;
GRANT UPDATE ON app.tenant_domains TO hl_definer;
GRANT INSERT (tenant_id, hostname, surface, verification_token_hash) ON app.tenant_domains TO hl_app;
