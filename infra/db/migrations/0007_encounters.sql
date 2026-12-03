-- 0007 clinical encounters (F06 write side, AT12). Runs as hl_migrator.
-- Owner decisions 2026-11-30 (ADR-0011):
--   D1 only the treating (assigned, approved, active) clinician reads and writes a note; an erroneous signed note is
--      voided with a mandatory reason, the original text retained; a new note may then be written for the booking.
--   D2 release to the patient is explicit: for the note, and separately for every addendum. A release is never withdrawn.
-- `not_started` is represented by the absence of a row.

CREATE TYPE app.encounter_status AS ENUM ('draft', 'signed', 'amended', 'voided_with_reason');

-- Lets encounters reference the booking together with its patient and provider (no mismatched attribution).
ALTER TABLE app.bookings ADD CONSTRAINT bookings_tenant_id_patient_provider_key UNIQUE (tenant_id, id, patient_id, provider_id);

CREATE TABLE app.encounters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  booking_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  author_user_id uuid NOT NULL REFERENCES app.users(id),
  status app.encounter_status NOT NULL DEFAULT 'draft',
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 20000),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  signed_at timestamptz,
  signed_by uuid REFERENCES app.users(id),
  released_at timestamptz,
  released_by uuid REFERENCES app.users(id),
  voided_at timestamptz,
  voided_by uuid REFERENCES app.users(id),
  void_reason text CHECK (void_reason IS NULL OR length(void_reason) BETWEEN 3 AND 500),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, booking_id, patient_id, provider_id) REFERENCES app.bookings (tenant_id, id, patient_id, provider_id),
  FOREIGN KEY (tenant_id, patient_id) REFERENCES app.patients (tenant_id, id),
  FOREIGN KEY (tenant_id, provider_id) REFERENCES app.providers (tenant_id, id),
  CONSTRAINT encounters_signed_fields CHECK ((status = 'draft') = (signed_at IS NULL) AND (signed_at IS NULL) = (signed_by IS NULL)),
  CONSTRAINT encounters_release_fields CHECK ((released_at IS NULL) = (released_by IS NULL) AND (released_at IS NULL OR signed_at IS NOT NULL)),
  CONSTRAINT encounters_void_fields CHECK (
    (status = 'voided_with_reason') = (void_reason IS NOT NULL)
    AND (void_reason IS NULL) = (voided_at IS NULL) AND (voided_at IS NULL) = (voided_by IS NULL))
);
-- One live note per booking; voided notes are retained beside their replacement.
CREATE UNIQUE INDEX encounters_one_live_per_booking ON app.encounters (tenant_id, booking_id) WHERE status <> 'voided_with_reason';
CREATE INDEX encounters_patient ON app.encounters (tenant_id, patient_id);

CREATE TABLE app.encounter_addenda (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES app.tenants(id),
  encounter_id uuid NOT NULL,
  author_user_id uuid NOT NULL REFERENCES app.users(id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by uuid REFERENCES app.users(id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, encounter_id) REFERENCES app.encounters (tenant_id, id),
  CHECK ((released_at IS NULL) = (released_by IS NULL))
);
CREATE INDEX encounter_addenda_parent ON app.encounter_addenda (tenant_id, encounter_id, created_at);

-- ---------- Immutability guards (apply to every role, including the table owner) ----------
CREATE FUNCTION app.encounters_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'encounters are immutable: delete is not allowed';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.booking_id <> OLD.booking_id OR NEW.patient_id <> OLD.patient_id
     OR NEW.provider_id <> OLD.provider_id OR NEW.author_user_id <> OLD.author_user_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'encounters are immutable: identity and attribution cannot change';
  END IF;
  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft', 'signed') THEN
      RAISE EXCEPTION 'invalid encounter transition % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'invalid encounter transition: a draft cannot be released';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'voided_with_reason' THEN
    RAISE EXCEPTION 'encounters are immutable: a voided note cannot change';
  END IF;
  -- signed / amended: the clinical record is frozen.
  IF NEW.note IS DISTINCT FROM OLD.note OR NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.signed_by IS DISTINCT FROM OLD.signed_by THEN
    RAISE EXCEPTION 'encounters are immutable after signing';
  END IF;
  IF OLD.released_at IS NOT NULL AND (NEW.released_at IS DISTINCT FROM OLD.released_at OR NEW.released_by IS DISTINCT FROM OLD.released_by) THEN
    RAISE EXCEPTION 'encounters are immutable: a release cannot be changed or withdrawn';
  END IF;
  IF NEW.status NOT IN ('signed', 'amended', 'voided_with_reason') OR (OLD.status = 'amended' AND NEW.status = 'signed') THEN
    RAISE EXCEPTION 'invalid encounter transition % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER encounters_guard BEFORE UPDATE OR DELETE ON app.encounters FOR EACH ROW EXECUTE FUNCTION app.encounters_guard();

CREATE FUNCTION app.encounter_addenda_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'encounter addenda are immutable: delete is not allowed';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.encounter_id <> OLD.encounter_id OR NEW.author_user_id <> OLD.author_user_id
     OR NEW.body <> OLD.body OR NEW.created_at <> OLD.created_at OR OLD.released_at IS NOT NULL THEN
    RAISE EXCEPTION 'encounter addenda are immutable: only a one-time release is allowed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER encounter_addenda_guard BEFORE UPDATE OR DELETE ON app.encounter_addenda FOR EACH ROW EXECUTE FUNCTION app.encounter_addenda_guard();

-- ---------- Row level security ----------
ALTER TABLE app.encounters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.encounters FORCE ROW LEVEL SECURITY;
ALTER TABLE app.encounter_addenda ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.encounter_addenda FORCE ROW LEVEL SECURITY;

-- D1: the assigned clinician; D2: the patient only for a released, signed/amended note. No role-based clinical access.
CREATE POLICY read ON app.encounters FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND (provider_id = app.current_provider_id()
       OR (patient_id = app.current_patient_id() AND released_at IS NOT NULL AND status IN ('signed', 'amended'))));
CREATE POLICY clinician_insert ON app.encounters FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id()
  AND provider_id = app.current_provider_id()
  AND author_user_id = app.current_user_id()
  AND status = 'draft' AND signed_at IS NULL AND released_at IS NULL
  AND EXISTS (SELECT 1 FROM app.bookings b
              WHERE b.tenant_id = encounters.tenant_id AND b.id = encounters.booking_id AND b.provider_id = encounters.provider_id
                AND b.status IN ('checked_in', 'in_progress', 'service_delivered', 'completed')));
CREATE POLICY clinician_update ON app.encounters FOR UPDATE
  USING (tenant_id = app.current_tenant_id() AND provider_id = app.current_provider_id())
  WITH CHECK (tenant_id = app.current_tenant_id() AND provider_id = app.current_provider_id());

-- Addenda follow the parent's visibility (subquery is itself subject to encounters RLS); patients need the addendum's own release.
CREATE POLICY read ON app.encounter_addenda FOR SELECT USING (
  tenant_id = app.current_tenant_id()
  AND EXISTS (SELECT 1 FROM app.encounters e
              WHERE e.tenant_id = encounter_addenda.tenant_id AND e.id = encounter_addenda.encounter_id
                AND (e.provider_id = app.current_provider_id() OR encounter_addenda.released_at IS NOT NULL)));
CREATE POLICY clinician_insert ON app.encounter_addenda FOR INSERT WITH CHECK (
  tenant_id = app.current_tenant_id()
  AND author_user_id = app.current_user_id()
  AND released_at IS NULL
  AND EXISTS (SELECT 1 FROM app.encounters e
              WHERE e.tenant_id = encounter_addenda.tenant_id AND e.id = encounter_addenda.encounter_id
                AND e.provider_id = app.current_provider_id() AND e.status IN ('signed', 'amended')));
CREATE POLICY clinician_update ON app.encounter_addenda FOR UPDATE
  USING (tenant_id = app.current_tenant_id()
         AND EXISTS (SELECT 1 FROM app.encounters e WHERE e.tenant_id = encounter_addenda.tenant_id AND e.id = encounter_addenda.encounter_id
                       AND e.provider_id = app.current_provider_id()))
  WITH CHECK (tenant_id = app.current_tenant_id());

-- ---------- Grants (runtime role only; no DELETE, no worker access) ----------
GRANT SELECT ON app.encounters, app.encounter_addenda TO hl_app;
GRANT INSERT (tenant_id, booking_id, patient_id, provider_id, author_user_id, note) ON app.encounters TO hl_app;
GRANT UPDATE (note, status, version, updated_at, signed_at, signed_by, released_at, released_by, voided_at, voided_by, void_reason)
  ON app.encounters TO hl_app;
GRANT INSERT (tenant_id, encounter_id, author_user_id, body) ON app.encounter_addenda TO hl_app;
GRANT UPDATE (released_at, released_by) ON app.encounter_addenda TO hl_app;
