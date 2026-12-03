-- 0013 Branch/clinic model (decision D-22). Runs as hl_migrator.
-- A tenant has one or more branches; exactly one is the default. Every working period and every booking belongs to a branch of
-- its own tenant (composite FKs). A clinician's branches are the branches of their working periods (no separate table).

CREATE TYPE app.branch_status AS ENUM ('active', 'inactive');

CREATE TABLE app.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  code text NOT NULL CHECK (code ~ '^[a-z0-9-]{2,40}$'),
  name_ar text NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 120),
  name_en text NOT NULL CHECK (length(name_en) BETWEEN 1 AND 120),
  address_ar text CHECK (length(address_ar) <= 300),
  address_en text CHECK (length(address_en) <= 300),
  phone text CHECK (phone ~ '^\+?[0-9 ]{6,20}$'),
  is_default boolean NOT NULL DEFAULT false,
  status app.branch_status NOT NULL DEFAULT 'active',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (NOT is_default OR status = 'active')
);
CREATE UNIQUE INDEX branches_one_default ON app.branches (tenant_id) WHERE is_default;

-- Identity, code and default flag never change; the default branch cannot be deactivated (also enforced by the CHECK).
CREATE FUNCTION app.branches_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.code <> OLD.code OR NEW.is_default <> OLD.is_default OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'branch identity cannot change';
  END IF;
  IF OLD.is_default AND NEW.status <> 'active' THEN
    RAISE EXCEPTION 'the default branch cannot be deactivated' USING ERRCODE = 'HL422';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER branches_guard BEFORE UPDATE ON app.branches FOR EACH ROW EXECUTE FUNCTION app.branches_guard();

ALTER TABLE app.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.branches FORCE ROW LEVEL SECURITY;
-- Names and addresses are public catalog data; inactive branches stay readable so existing bookings keep their location.
-- The public listing filters to active branches in the API.
CREATE POLICY read ON app.branches FOR SELECT USING (tenant_id = app.current_tenant_id());
CREATE POLICY admin_insert ON app.branches FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin') AND NOT is_default);
CREATE POLICY admin_update ON app.branches FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
GRANT SELECT ON app.branches TO hl_app, hl_definer;
GRANT INSERT (tenant_id, code, name_ar, name_en, address_ar, address_en, phone) ON app.branches TO hl_app;
GRANT UPDATE (name_ar, name_en, address_ar, address_en, phone, status, version, updated_at) ON app.branches TO hl_app;

-- Deterministic default-branch id per tenant (version-4/variant bits set), shared with the seed (apps/api/src/db/seed.ts).
CREATE FUNCTION app.default_branch_uuid(p_tenant_id uuid) RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT (substr(h, 1, 12) || '4' || substr(h, 14, 3) || '8' || substr(h, 18, 15))::uuid FROM (SELECT md5('branch-main:' || p_tenant_id::text) AS h) x
$$;

-- Backfill: one default "Main clinic" per existing tenant.
INSERT INTO app.branches (id, tenant_id, code, name_ar, name_en, is_default)
SELECT app.default_branch_uuid(t.id), t.id, 'main', 'الفرع الرئيسي', 'Main clinic', true FROM app.tenants t
WHERE NOT EXISTS (SELECT 1 FROM app.branches b WHERE b.tenant_id = t.id AND b.is_default);

-- Working periods and bookings belong to a branch. Writers that do not name one get the tenant's default branch.
ALTER TABLE app.availability_rules ADD COLUMN branch_id uuid;
ALTER TABLE app.bookings ADD COLUMN branch_id uuid;
UPDATE app.availability_rules r SET branch_id = b.id FROM app.branches b WHERE b.tenant_id = r.tenant_id AND b.is_default AND r.branch_id IS NULL;
UPDATE app.bookings k SET branch_id = b.id FROM app.branches b WHERE b.tenant_id = k.tenant_id AND b.is_default AND k.branch_id IS NULL;
ALTER TABLE app.availability_rules ALTER COLUMN branch_id SET NOT NULL,
  ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES app.branches (tenant_id, id);
ALTER TABLE app.bookings ALTER COLUMN branch_id SET NOT NULL,
  ADD FOREIGN KEY (tenant_id, branch_id) REFERENCES app.branches (tenant_id, id);

CREATE FUNCTION app.default_branch_fill() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    SELECT b.id INTO NEW.branch_id FROM app.branches b WHERE b.tenant_id = NEW.tenant_id AND b.is_default;
    IF NEW.branch_id IS NULL THEN
      RAISE EXCEPTION 'tenant has no default branch';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER default_branch_fill BEFORE INSERT ON app.availability_rules FOR EACH ROW EXECUTE FUNCTION app.default_branch_fill();
CREATE TRIGGER default_branch_fill BEFORE INSERT ON app.bookings FOR EACH ROW EXECUTE FUNCTION app.default_branch_fill();
GRANT INSERT (branch_id) ON app.availability_rules TO hl_app;
GRANT UPDATE (branch_id) ON app.bookings TO hl_app;

-- Free slots now name their branch and can be filtered by it. Same rules as before otherwise.
DROP FUNCTION app.available_slots(uuid, date, integer);
CREATE FUNCTION app.available_slots(p_service_id uuid, p_from date, p_days integer, p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (provider_id uuid, starts_at timestamptz, ends_at timestamptz, branch_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH t AS (SELECT id, timezone FROM app.tenants WHERE id = app.current_tenant_id() AND status = 'active'),
  s AS (SELECT sv.id, sv.duration_minutes FROM app.services sv JOIN t ON sv.tenant_id = t.id
        WHERE sv.id = p_service_id AND sv.status = 'active'),
  p AS (SELECT pr.id FROM app.providers pr
        JOIN app.provider_services ps ON ps.tenant_id = pr.tenant_id AND ps.provider_id = pr.id
        JOIN s ON s.id = ps.service_id
        JOIN t ON t.id = pr.tenant_id
        WHERE pr.status = 'approved'
          AND EXISTS (SELECT 1 FROM app.provider_credentials c
                      WHERE c.tenant_id = pr.tenant_id AND c.provider_id = pr.id AND c.status = 'verified'
                        AND c.valid_from <= current_date AND (c.valid_until IS NULL OR c.valid_until >= current_date))),
  d AS (SELECT (p_from + g)::date AS day FROM generate_series(0, least(greatest(p_days, 1), 14) - 1) AS g),
  w AS (SELECT p.id AS provider_id, d.day, r.start_minute, r.end_minute, r.branch_id
        FROM p JOIN app.availability_rules r ON r.provider_id = p.id AND r.tenant_id = (SELECT id FROM t)
        JOIN app.branches br ON br.tenant_id = r.tenant_id AND br.id = r.branch_id AND br.status = 'active'
        JOIN d ON extract(dow FROM d.day)::int = r.weekday
        WHERE r.valid_from <= d.day AND (r.valid_until IS NULL OR r.valid_until >= d.day)
          AND (p_branch_id IS NULL OR r.branch_id = p_branch_id)),
  c AS (SELECT w.provider_id, w.branch_id,
               ((w.day + make_interval(mins => m)) AT TIME ZONE (SELECT timezone FROM t)) AS starts_at,
               s.duration_minutes
        FROM w CROSS JOIN s
        CROSS JOIN LATERAL generate_series(w.start_minute, w.end_minute - s.duration_minutes, s.duration_minutes) AS m)
  SELECT c.provider_id, c.starts_at, c.starts_at + make_interval(mins => c.duration_minutes), c.branch_id
  FROM c
  WHERE c.starts_at > now() + interval '30 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM app.bookings b
      WHERE b.tenant_id = (SELECT id FROM t)
        AND b.provider_id = c.provider_id
        AND b.status IN ('slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed')
        AND NOT (b.status = 'slot_held' AND b.hold_expires_at <= now())
        AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(c.starts_at, c.starts_at + make_interval(mins => c.duration_minutes), '[)'))
  ORDER BY 2, 1
$$;
GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.available_slots(uuid, date, integer, uuid) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;
REVOKE ALL ON FUNCTION app.available_slots(uuid, date, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.available_slots(uuid, date, integer, uuid) TO hl_app;
