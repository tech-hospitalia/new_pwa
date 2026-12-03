-- 0002 booking vertical slice: surfaces, catalog, providers/credentials, availability, bookings, consent,
-- idempotency, outbox, notifications. Runs as hl_migrator. All tenant tables FORCE RLS.

-- ---------- App surfaces: each tenant hostname serves exactly one surface ----------
CREATE TYPE app.app_surface AS ENUM ('patient', 'provider', 'admin');
ALTER TABLE app.tenant_domains ADD COLUMN surface app.app_surface NOT NULL DEFAULT 'patient';
DROP INDEX app.tenant_domains_one_primary;
CREATE UNIQUE INDEX tenant_domains_one_primary ON app.tenant_domains (tenant_id, surface) WHERE is_primary;

DROP FUNCTION app.resolve_tenant_by_host(text);
CREATE FUNCTION app.resolve_tenant_by_host(p_host text)
RETURNS TABLE (tenant_id uuid, tenant_status app.tenant_status, surface app.app_surface)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.id, t.status, d.surface
  FROM app.tenant_domains d JOIN app.tenants t ON t.id = d.tenant_id
  WHERE d.hostname = lower(p_host) AND d.status = 'verified'
$$;

-- ---------- Types ----------
CREATE TYPE app.service_modality AS ENUM ('clinic', 'video', 'home_physician', 'home_nursing', 'home_physio', 'home_sample');
CREATE TYPE app.record_status AS ENUM ('active', 'inactive');
CREATE TYPE app.provider_status AS ENUM ('pending', 'approved', 'suspended');
CREATE TYPE app.credential_status AS ENUM ('pending', 'verified', 'rejected');
CREATE TYPE app.booking_status AS ENUM ('draft', 'slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress',
  'service_delivered', 'completed', 'cancelled', 'no_show', 'expired');
CREATE TYPE app.payment_status AS ENUM ('not_required', 'pending', 'authorized', 'paid', 'failed', 'cancelled',
  'refund_pending', 'partially_refunded', 'refunded', 'disputed');
CREATE TYPE app.consent_purpose AS ENUM ('privacy_notice', 'terms_of_use', 'clinical_processing', 'marketing');
CREATE TYPE app.consent_decision AS ENUM ('granted', 'withdrawn');
CREATE TYPE app.notification_channel AS ENUM ('in_app', 'email', 'sms');
CREATE TYPE app.notification_status AS ENUM ('delivered', 'suppressed', 'failed');

-- ---------- Catalog ----------
CREATE TABLE app.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  code text NOT NULL CHECK (code ~ '^[a-z0-9-]{2,40}$'),
  name_ar text NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 120),
  name_en text NOT NULL CHECK (length(name_en) BETWEEN 1 AND 120),
  description_ar text NOT NULL DEFAULT '' CHECK (length(description_ar) <= 2000),
  description_en text NOT NULL DEFAULT '' CHECK (length(description_en) <= 2000),
  preparation_ar text NOT NULL DEFAULT '' CHECK (length(preparation_ar) <= 1000),
  preparation_en text NOT NULL DEFAULT '' CHECK (length(preparation_en) <= 1000),
  location_ar text NOT NULL DEFAULT '' CHECK (length(location_ar) <= 200),
  location_en text NOT NULL DEFAULT '' CHECK (length(location_en) <= 200),
  category text NOT NULL CHECK (category ~ '^[a-z0-9-]{2,40}$'),
  modality app.service_modality NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  cancellation_hours integer NOT NULL DEFAULT 24 CHECK (cancellation_hours BETWEEN 0 AND 720),
  status app.record_status NOT NULL DEFAULT 'active',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE app.providers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid REFERENCES app.users(id),
  display_name_ar text NOT NULL CHECK (length(display_name_ar) BETWEEN 1 AND 120),
  display_name_en text NOT NULL CHECK (length(display_name_en) BETWEEN 1 AND 120),
  specialty_ar text NOT NULL DEFAULT '',
  specialty_en text NOT NULL DEFAULT '',
  status app.provider_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE app.provider_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  credential_type text NOT NULL CHECK (credential_type ~ '^[a-z_]{2,40}$'),
  issuing_authority text NOT NULL CHECK (length(issuing_authority) BETWEEN 1 AND 160),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 80),
  valid_from date NOT NULL,
  valid_until date,
  status app.credential_status NOT NULL DEFAULT 'pending',
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, provider_id) REFERENCES app.providers (tenant_id, id),
  UNIQUE (tenant_id, id),
  CHECK (valid_until IS NULL OR valid_until >= valid_from),
  CHECK (status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

CREATE TABLE app.provider_services (
  tenant_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  service_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, provider_id, service_id),
  FOREIGN KEY (tenant_id, provider_id) REFERENCES app.providers (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES app.services (tenant_id, id)
);

-- Weekly windows in the tenant's local time. weekday follows PostgreSQL extract(dow): 0 = Sunday.
CREATE TABLE app.availability_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  valid_from date NOT NULL DEFAULT current_date,
  valid_until date,
  FOREIGN KEY (tenant_id, provider_id) REFERENCES app.providers (tenant_id, id),
  CHECK (end_minute > start_minute)
);

-- ---------- Bookings ----------
CREATE TABLE app.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  service_id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status app.booking_status NOT NULL,
  payment_status app.payment_status NOT NULL DEFAULT 'not_required',
  hold_expires_at timestamptz,
  -- Price snapshot at hold time (minor units).
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  tax_minor bigint NOT NULL CHECK (tax_minor >= 0),
  currency char(3) NOT NULL,
  cancellation_hours integer NOT NULL,
  cancel_reason text CHECK (cancel_reason IS NULL OR cancel_reason ~ '^[a-z_]{2,40}$'),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES app.patients (tenant_id, id),
  FOREIGN KEY (tenant_id, provider_id) REFERENCES app.providers (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES app.services (tenant_id, id),
  UNIQUE (tenant_id, id),
  CHECK (ends_at > starts_at),
  CHECK (status <> 'slot_held' OR hold_expires_at IS NOT NULL),
  -- Exclusive provider time and no overlapping appointments for the same patient (AT03).
  CONSTRAINT bookings_provider_no_overlap EXCLUDE USING gist (
    tenant_id WITH =, provider_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (status IN ('slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed')),
  CONSTRAINT bookings_patient_no_overlap EXCLUDE USING gist (
    tenant_id WITH =, patient_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
    WHERE (status IN ('slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed'))
);
CREATE INDEX bookings_patient_time ON app.bookings (tenant_id, patient_id, starts_at);
CREATE INDEX bookings_provider_time ON app.bookings (tenant_id, provider_id, starts_at);
CREATE INDEX bookings_held ON app.bookings (hold_expires_at) WHERE status = 'slot_held';

-- Identity and price snapshot are immutable after creation (reassignment would be a separate audited operation).
CREATE FUNCTION app.bookings_guard_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.patient_id <> OLD.patient_id OR NEW.provider_id <> OLD.provider_id
     OR NEW.service_id <> OLD.service_id OR NEW.price_minor <> OLD.price_minor OR NEW.tax_minor <> OLD.tax_minor
     OR NEW.currency <> OLD.currency OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'booking identity and price snapshot are immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bookings_immutable BEFORE UPDATE ON app.bookings FOR EACH ROW EXECUTE FUNCTION app.bookings_guard_immutable();

CREATE TABLE app.booking_status_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  booking_id uuid NOT NULL,
  from_status app.booking_status,
  to_status app.booking_status NOT NULL,
  actor_user_id uuid,
  reason text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES app.bookings (tenant_id, id)
);

-- ---------- Consent ledger (append-only) ----------
CREATE TABLE app.consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  purpose app.consent_purpose NOT NULL,
  version text NOT NULL CHECK (length(version) BETWEEN 1 AND 40),
  decision app.consent_decision NOT NULL,
  actor_user_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'seed')),
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consents_lookup ON app.consents (tenant_id, user_id, purpose, decided_at DESC, id DESC);
CREATE TRIGGER consents_append_only BEFORE UPDATE OR DELETE ON app.consents FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- ---------- Idempotency (bound to tenant, actor, operation, request hash) ----------
CREATE TABLE app.idempotency_keys (
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  actor_user_id uuid NOT NULL,
  operation text NOT NULL,
  idem_key text NOT NULL CHECK (idem_key ~ '^[A-Za-z0-9_-]{8,100}$'),
  request_hash text NOT NULL,
  status_code integer NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, actor_user_id, operation, idem_key)
);

-- ---------- Transactional outbox and notifications ----------
CREATE TABLE app.outbox_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  topic text NOT NULL CHECK (topic ~ '^[a-z_.]{3,60}$'),
  aggregate_id uuid NOT NULL,
  -- Opaque identifiers only; no names, contact details or clinical content.
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  processed_at timestamptz,
  dead_at timestamptz,
  last_error text CHECK (last_error IS NULL OR last_error ~ '^[A-Za-z0-9_:.-]{1,80}$')
);
CREATE INDEX outbox_pending ON app.outbox_events (available_at, id) WHERE processed_at IS NULL AND dead_at IS NULL;

CREATE TABLE app.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  user_id uuid NOT NULL REFERENCES app.users(id),
  booking_id uuid,
  template_key text NOT NULL CHECK (template_key ~ '^[a-z_.]{3,60}$'),
  channel app.notification_channel NOT NULL,
  status app.notification_status NOT NULL,
  status_reason text,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (tenant_id, dedupe_key),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES app.bookings (tenant_id, id)
);
CREATE INDEX notifications_user ON app.notifications (tenant_id, user_id, created_at DESC);

-- ---------- RLS ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['services','providers','provider_credentials','provider_services','availability_rules','bookings',
                           'booking_status_events','consents','idempotency_keys','outbox_events','notifications'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Definer helpers break policy recursion (patients <-> bookings) and read memberships consistently.
CREATE FUNCTION app.has_role(VARIADIC p_roles app.member_role[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM app.memberships m
                 WHERE m.tenant_id = app.current_tenant_id() AND m.user_id = app.current_user_id()
                   AND m.status = 'active' AND m.role = ANY (p_roles))
$$;
CREATE FUNCTION app.current_patient_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.id FROM app.patients p WHERE p.tenant_id = app.current_tenant_id() AND p.user_id = app.current_user_id()
$$;
CREATE FUNCTION app.current_provider_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p.id FROM app.providers p
  WHERE p.tenant_id = app.current_tenant_id() AND p.user_id = app.current_user_id() AND p.status = 'approved'
$$;

-- Catalog: active services public within tenant; admins see all and write.
CREATE POLICY read ON app.services FOR SELECT USING (
  tenant_id = app.current_tenant_id() AND (status = 'active' OR app.has_role('tenant_admin')));
CREATE POLICY admin_write ON app.services FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_update ON app.services FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));

CREATE POLICY read ON app.providers FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND (status = 'approved' OR app.has_role('tenant_admin', 'scheduler') OR user_id = app.current_user_id()));
CREATE POLICY admin_write ON app.providers FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_update ON app.providers FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));

CREATE POLICY read ON app.provider_credentials FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND (status = 'verified' OR app.has_role('tenant_admin', 'scheduler') OR provider_id = app.current_provider_id()));
CREATE POLICY admin_write ON app.provider_credentials FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_update ON app.provider_credentials FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'))
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));

CREATE POLICY read ON app.provider_services FOR SELECT USING (tenant_id = app.current_tenant_id());
CREATE POLICY admin_write ON app.provider_services FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_delete ON app.provider_services FOR DELETE USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));

CREATE POLICY read ON app.availability_rules FOR SELECT USING (
  tenant_id = app.current_tenant_id() AND (app.has_role('tenant_admin', 'scheduler') OR provider_id = app.current_provider_id()));
CREATE POLICY admin_write ON app.availability_rules FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));
CREATE POLICY admin_delete ON app.availability_rules FOR DELETE USING (tenant_id = app.current_tenant_id() AND app.has_role('tenant_admin'));

-- Bookings: patient own, provider assigned, scheduler/tenant admin operational. Transition rules live in the API.
CREATE POLICY read ON app.bookings FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND (patient_id = app.current_patient_id() OR provider_id = app.current_provider_id() OR app.has_role('scheduler', 'tenant_admin')));
CREATE POLICY patient_insert ON app.bookings FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND patient_id = app.current_patient_id() AND created_by = app.current_user_id());
CREATE POLICY update_visible ON app.bookings FOR UPDATE
  USING (tenant_id = app.current_tenant_id()
         AND (patient_id = app.current_patient_id() OR provider_id = app.current_provider_id() OR app.has_role('scheduler', 'tenant_admin')))
  WITH CHECK (tenant_id = app.current_tenant_id());

CREATE POLICY read ON app.booking_status_events FOR SELECT USING (
  tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM app.bookings b WHERE b.tenant_id = booking_status_events.tenant_id AND b.id = booking_status_events.booking_id));
CREATE POLICY insert_tenant ON app.booking_status_events FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id());

-- Patients: replace Phase 1 self-only policy with self + care relationship + operational read.
DROP POLICY patient_self ON app.patients;
CREATE POLICY patient_self ON app.patients FOR ALL
  USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
CREATE POLICY staff_read ON app.patients FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND (app.has_role('scheduler', 'tenant_admin')
       OR EXISTS (SELECT 1 FROM app.bookings b WHERE b.tenant_id = patients.tenant_id AND b.patient_id = patients.id
                  AND b.provider_id = app.current_provider_id())));

CREATE POLICY own ON app.consents FOR SELECT USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
CREATE POLICY own_insert ON app.consents FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id() AND user_id = app.current_user_id() AND actor_user_id = app.current_user_id());

CREATE POLICY own ON app.idempotency_keys FOR ALL
  USING (tenant_id = app.current_tenant_id() AND actor_user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND actor_user_id = app.current_user_id());

CREATE POLICY tenant_scope ON app.outbox_events FOR ALL
  USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());

CREATE POLICY own_read ON app.notifications FOR SELECT USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
CREATE POLICY own_mark_read ON app.notifications FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND user_id = app.current_user_id());
-- Worker inserts within tenant context (no user); constrained to tenant.
CREATE POLICY worker_insert ON app.notifications FOR INSERT WITH CHECK (tenant_id = app.current_tenant_id());

-- ---------- Narrow SECURITY DEFINER operations ----------
-- Free slots for one service in the CURRENT tenant only. Reveals busy/free, never booking details.
CREATE FUNCTION app.available_slots(p_service_id uuid, p_from date, p_days integer)
RETURNS TABLE (provider_id uuid, starts_at timestamptz, ends_at timestamptz)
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
  w AS (SELECT p.id AS provider_id, d.day, r.start_minute, r.end_minute
        FROM p JOIN app.availability_rules r ON r.provider_id = p.id AND r.tenant_id = (SELECT id FROM t)
        JOIN d ON extract(dow FROM d.day)::int = r.weekday
        WHERE r.valid_from <= d.day AND (r.valid_until IS NULL OR r.valid_until >= d.day)),
  c AS (SELECT w.provider_id,
               ((w.day + make_interval(mins => m)) AT TIME ZONE (SELECT timezone FROM t)) AS starts_at,
               s.duration_minutes
        FROM w CROSS JOIN s
        CROSS JOIN LATERAL generate_series(w.start_minute, w.end_minute - s.duration_minutes, s.duration_minutes) AS m)
  SELECT c.provider_id, c.starts_at, c.starts_at + make_interval(mins => c.duration_minutes)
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

-- Expire stale holds (current tenant when context is set, otherwise all tenants for the worker).
CREATE FUNCTION app.expire_stale_holds() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE n integer;
BEGIN
  WITH x AS (
    UPDATE app.bookings SET status = 'expired', updated_at = now(), version = version + 1
    WHERE status = 'slot_held' AND hold_expires_at <= now()
      AND (app.current_tenant_id() IS NULL OR tenant_id = app.current_tenant_id())
    RETURNING id, tenant_id),
  e AS (
    INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, reason)
    SELECT tenant_id, id, 'slot_held', 'expired', 'hold_expired' FROM x RETURNING 1)
  SELECT count(*) INTO n FROM e;
  RETURN n;
END $$;

-- Worker lease on outbox rows across tenants. Returns only ids + tenant; processing happens under tenant RLS.
CREATE FUNCTION app.claim_outbox(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (id bigint, tenant_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE app.outbox_events o
  SET locked_until = now() + make_interval(secs => least(greatest(p_lease_seconds, 5), 300)), attempts = o.attempts + 1
  WHERE o.id IN (
    SELECT q.id FROM app.outbox_events q
    WHERE q.processed_at IS NULL AND q.dead_at IS NULL AND q.available_at <= now()
      AND (q.locked_until IS NULL OR q.locked_until < now())
    ORDER BY q.available_at, q.id
    LIMIT least(greatest(p_limit, 1), 100)
    FOR UPDATE SKIP LOCKED)
  RETURNING o.id, o.tenant_id
$$;

-- Minimal booking state for the worker (no user context): current tenant only.
CREATE FUNCTION app.booking_state(p_booking_id uuid)
RETURNS TABLE (status app.booking_status, starts_at timestamptz, patient_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT b.status, b.starts_at, p.user_id
  FROM app.bookings b JOIN app.patients p ON p.tenant_id = b.tenant_id AND p.id = b.patient_id
  WHERE b.tenant_id = app.current_tenant_id() AND b.id = p_booking_id
$$;

-- Audited role grants by a tenant admin, only to users already belonging to the tenant.
CREATE FUNCTION app.admin_set_role(p_user_id uuid, p_role app.member_role, p_active boolean, p_correlation text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF app.current_tenant_id() IS NULL OR NOT app.has_role('tenant_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_role IN ('tenant_admin', 'auditor', 'patient') THEN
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

GRANT CREATE ON SCHEMA app TO hl_definer;
ALTER FUNCTION app.resolve_tenant_by_host(text) OWNER TO hl_definer;
ALTER FUNCTION app.has_role(app.member_role[]) OWNER TO hl_definer;
ALTER FUNCTION app.current_patient_id() OWNER TO hl_definer;
ALTER FUNCTION app.current_provider_id() OWNER TO hl_definer;
ALTER FUNCTION app.available_slots(uuid, date, integer) OWNER TO hl_definer;
ALTER FUNCTION app.expire_stale_holds() OWNER TO hl_definer;
ALTER FUNCTION app.claim_outbox(integer, integer) OWNER TO hl_definer;
ALTER FUNCTION app.booking_state(uuid) OWNER TO hl_definer;
ALTER FUNCTION app.admin_set_role(uuid, app.member_role, boolean, text) OWNER TO hl_definer;
REVOKE CREATE ON SCHEMA app FROM hl_definer;

REVOKE ALL ON FUNCTION app.resolve_tenant_by_host(text), app.has_role(app.member_role[]), app.current_patient_id(),
  app.current_provider_id(), app.available_slots(uuid, date, integer), app.expire_stale_holds(),
  app.claim_outbox(integer, integer), app.booking_state(uuid), app.admin_set_role(uuid, app.member_role, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_tenant_by_host(text), app.has_role(app.member_role[]), app.current_patient_id(),
  app.current_provider_id(), app.available_slots(uuid, date, integer), app.expire_stale_holds(),
  app.claim_outbox(integer, integer), app.booking_state(uuid), app.admin_set_role(uuid, app.member_role, boolean, text) TO hl_app;

GRANT SELECT ON app.memberships, app.patients, app.services, app.providers, app.provider_services,
  app.provider_credentials, app.availability_rules TO hl_definer;
GRANT SELECT, UPDATE ON app.bookings, app.outbox_events TO hl_definer;
GRANT INSERT ON app.booking_status_events, app.audit_events TO hl_definer;
GRANT INSERT, UPDATE ON app.memberships TO hl_definer;

-- Runtime grants (DML only; no DELETE except join/availability tables managed by admins).
GRANT SELECT, INSERT, UPDATE ON app.services, app.providers, app.provider_credentials TO hl_app;
GRANT SELECT, INSERT, DELETE ON app.provider_services, app.availability_rules TO hl_app;
GRANT SELECT, INSERT, UPDATE ON app.bookings TO hl_app;
GRANT SELECT, INSERT ON app.booking_status_events, app.consents TO hl_app;
GRANT SELECT, INSERT ON app.idempotency_keys TO hl_app;
GRANT SELECT, INSERT, UPDATE ON app.outbox_events TO hl_app;
GRANT SELECT, INSERT, UPDATE (read_at) ON app.notifications TO hl_app;
