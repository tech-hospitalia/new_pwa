import { z } from 'zod';
import { FEATURE_FLAGS, publicBrandingSchema } from '@hl/tenant-config';

/** Stable, non-enumerating error codes. Messages are generic; clients localise by code. */
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CSRF_FAILED',
  'FEATURE_DISABLED',
  'TENANT_UNAVAILABLE',
  'BAD_REQUEST',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
  'CONSENT_REQUIRED',
  'SLOT_UNAVAILABLE',
  'IDEMPOTENCY_MISMATCH',
  'STALE_VERSION',
  'INVALID_TRANSITION',
  'POLICY_WINDOW',
  'HOLD_LIMIT',
  'RELEASE_MISMATCH',
  'STEP_UP_REQUIRED',
  'LICENCE_NOT_VALID',
  'ACCOUNT_LOCKED',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const errorEnvelopeSchema = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), correlationId: z.string() }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

const bilingual = z.object({ ar: z.string(), en: z.string() });
export const bilingualSchema = bilingual;

/** GET /api/v1/tenants/current — public branding only; never private config or secret refs. */
export const currentTenantResponseSchema = z.object({
  tenant: z.object({
    slug: z.string(),
    country: z.string(),
    currency: z.string(),
    timezone: z.string(),
    configVersion: z.number().int(),
    branding: z.object({
      displayName: bilingual,
      tagline: bilingual,
      colors: z.object({
        primary: z.string(),
        primaryStrong: z.string(),
        onPrimary: z.string(),
        surface: z.string(),
        text: z.string(),
      }),
      font: z.string(),
      logoAssetKey: z.string().nullable(),
      defaultLocale: z.enum(['ar', 'en']),
      supportContact: z.object({ phone: z.string().nullable(), email: z.string().nullable() }),
      legal: z.object({ privacyVersion: z.string(), termsVersion: z.string() }),
      emergencyNotice: bilingual,
    }),
    features: z.record(z.string(), z.boolean()),
  }),
});
export type CurrentTenantResponse = z.infer<typeof currentTenantResponseSchema>;

/** GET /api/v1/me */
export const meResponseSchema = z.object({
  user: z.object({ id: z.string().uuid(), roles: z.array(z.string()) }),
  patient: z
    .object({
      id: z.string().uuid(),
      givenName: z.string(),
      familyName: z.string(),
      preferredLocale: z.enum(['ar', 'en']),
      createdAt: z.string(),
      /** Optimistic-concurrency token for PATCH /patients/me. */
      version: z.number().int(),
    })
    .nullable(),
  csrfToken: z.string(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** POST /api/v1/patients/me — minimum profile (F02). */
export const createPatientRequestSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100),
    familyName: z.string().trim().min(1).max(100),
    preferredLocale: z.enum(['ar', 'en']),
  })
  .strict();
export type CreatePatientRequest = z.infer<typeof createPatientRequestSchema>;

/** PATCH /api/v1/patients/me — edit own minimum profile (legacy parity LEG-PROF-002); version must match. */
export const updatePatientRequestSchema = createPatientRequestSchema.extend({ version: z.number().int().min(1) }).strict();
export const patientProfileSchema = z.object({
  givenName: z.string(),
  familyName: z.string(),
  preferredLocale: z.enum(['ar', 'en']),
  version: z.number().int(),
});

// ---------------------------------------------------------------------------------------------------------------
// Phase 2: catalog, availability, appointments, consent, notifications, provider and admin operations.
// ---------------------------------------------------------------------------------------------------------------
export const MODALITIES = ['clinic', 'video', 'home_physician', 'home_nursing', 'home_physio', 'home_sample'] as const;
export type Modality = (typeof MODALITIES)[number];

export const BOOKING_STATUSES = [
  'draft', 'slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed', 'cancelled', 'no_show', 'expired',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

const uuid = z.string().uuid();
const isoInstant = z.string().datetime({ offset: true });

export const serviceSummarySchema = z.object({
  id: uuid,
  code: z.string(),
  name: bilingual,
  category: z.string(),
  modality: z.enum(MODALITIES),
  durationMinutes: z.number().int(),
  priceMinor: z.number().int(),
  taxMinor: z.number().int(),
  currency: z.string(),
  cancellationHours: z.number().int(),
  location: bilingual,
});
export type ServiceSummary = z.infer<typeof serviceSummarySchema>;

export const providerPublicSchema = z.object({
  id: uuid,
  displayName: bilingual,
  specialty: bilingual,
  credentials: z.array(z.object({ type: z.string(), issuingAuthority: z.string(), validUntil: z.string().nullable() })),
});
export type ProviderPublic = z.infer<typeof providerPublicSchema>;

export const serviceDetailSchema = serviceSummarySchema.extend({
  description: bilingual,
  preparation: bilingual,
  providers: z.array(providerPublicSchema),
});
export type ServiceDetail = z.infer<typeof serviceDetailSchema>;

export const listServicesQuerySchema = z
  .object({
    modality: z.enum(MODALITIES).optional(),
    category: z.string().regex(/^[a-z0-9-]{2,40}$/).optional(),
    q: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

export const availabilityQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    days: z.coerce.number().int().min(1).max(14).default(7),
    providerId: uuid.optional(),
    /** D-22: only slots at this branch. */
    branchId: uuid.optional(),
  })
  .strict();

export const slotSchema = z.object({ providerId: uuid, startsAt: isoInstant, endsAt: isoInstant, branchId: uuid });
export type Slot = z.infer<typeof slotSchema>;

export const createAppointmentRequestSchema = z.object({ serviceId: uuid, providerId: uuid, startsAt: isoInstant }).strict();
export const versionedRequestSchema = z.object({ version: z.number().int().min(1) }).strict();
export const cancelRequestSchema = z.object({ version: z.number().int().min(1), reason: z.enum(['patient_request', 'schedule_conflict', 'other']) }).strict();
export const rescheduleRequestSchema = z.object({ version: z.number().int().min(1), startsAt: isoInstant }).strict();

export const appointmentSchema = z.object({
  id: uuid,
  status: z.enum(BOOKING_STATUSES),
  paymentStatus: z.string(),
  startsAt: isoInstant,
  endsAt: isoInstant,
  holdExpiresAt: isoInstant.nullable(),
  priceMinor: z.number().int(),
  taxMinor: z.number().int(),
  currency: z.string(),
  cancellationHours: z.number().int(),
  version: z.number().int(),
  service: z.object({ id: uuid, name: bilingual, modality: z.enum(MODALITIES), location: bilingual }),
  provider: z.object({ id: uuid, displayName: bilingual }),
  /** D-22: where the visit takes place (taken from the booked slot, never from the client). */
  branch: z.object({ id: uuid, name: bilingual }),
  canCancel: z.boolean(),
  canReschedule: z.boolean(),
});
export type Appointment = z.infer<typeof appointmentSchema>;

export const pageSchema = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const CONSENT_PURPOSES = ['privacy_notice', 'terms_of_use', 'clinical_processing', 'marketing'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export const REQUIRED_CONSENTS: readonly ConsentPurpose[] = ['privacy_notice', 'terms_of_use', 'clinical_processing'];

export const consentDecisionRequestSchema = z
  .object({
    decisions: z
      .array(z.object({ purpose: z.enum(CONSENT_PURPOSES), decision: z.enum(['granted', 'withdrawn']) }).strict())
      .min(1)
      .max(4),
  })
  .strict();

export const consentStateSchema = z.object({
  purposes: z.array(
    z.object({
      purpose: z.enum(CONSENT_PURPOSES),
      required: z.boolean(),
      currentVersion: z.string(),
      decision: z.enum(['granted', 'withdrawn']).nullable(),
      decidedVersion: z.string().nullable(),
      upToDate: z.boolean(),
    }),
  ),
  bookingAllowed: z.boolean(),
});
export type ConsentState = z.infer<typeof consentStateSchema>;

export const notificationSchema = z.object({
  id: uuid,
  templateKey: z.string(),
  bookingId: uuid.nullable(),
  createdAt: isoInstant,
  read: z.boolean(),
});

// ---- Workforce ----
export const scheduleItemSchema = z.object({
  id: uuid,
  status: z.enum(BOOKING_STATUSES),
  startsAt: isoInstant,
  endsAt: isoInstant,
  version: z.number().int(),
  service: z.object({ name: bilingual, modality: z.enum(MODALITIES) }),
  patient: z.object({ givenName: z.string(), familyName: z.string() }),
});

export const adminServiceUpsertSchema = z
  .object({
    code: z.string().regex(/^[a-z0-9-]{2,40}$/),
    name: z.object({ ar: z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120) }).strict(),
    description: z.object({ ar: z.string().max(2000), en: z.string().max(2000) }).strict(),
    preparation: z.object({ ar: z.string().max(1000), en: z.string().max(1000) }).strict(),
    location: z.object({ ar: z.string().max(200), en: z.string().max(200) }).strict(),
    category: z.string().regex(/^[a-z0-9-]{2,40}$/),
    modality: z.enum(MODALITIES),
    durationMinutes: z.number().int().min(5).max(480),
    priceMinor: z.number().int().min(0).max(100_000_000),
    taxRateBp: z.number().int().min(0).max(10_000),
    cancellationHours: z.number().int().min(0).max(720),
    providerIds: z.array(uuid).max(50).default([]),
  })
  .strict();
export type AdminServiceUpsert = z.infer<typeof adminServiceUpsertSchema>;

export const adminServicePatchSchema = z
  .object({
    version: z.number().int().min(1),
    status: z.enum(['active', 'inactive']).optional(),
    priceMinor: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

export const adminAvailabilitySchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            weekday: z.number().int().min(0).max(6),
            startMinute: z.number().int().min(0).max(1439),
            endMinute: z.number().int().min(1).max(1440),
            /** D-22: the branch of this working period; omitted → the tenant's default branch. */
            branchId: uuid.optional(),
          })
          .strict()
          .refine((r) => r.endMinute > r.startMinute, 'endMinute must be after startMinute'),
      )
      .max(28)
      // No overlapping periods on the same weekday (review finding: overlaps produced duplicate slots).
      .refine(
        (rules) => rules.every((a, i) => rules.every((b, j) => i === j || a.weekday !== b.weekday || a.endMinute <= b.startMinute || b.endMinute <= a.startMinute)),
        'periods on the same day must not overlap',
      ),
    /** Content hash of the clinician's current rules as last read (GET /admin/providers); a stale value → STALE_VERSION. */
    expectedVersion: z.string().regex(/^[0-9a-f]{32}$/),
  })
  .strict();

export const adminRoleRequestSchema = z
  .object({ role: z.enum(['provider', 'scheduler', 'billing']), active: z.boolean() })
  .strict();

// ---------- Clinical encounters (F06, ADR-0011) ----------
export const ENCOUNTER_STATUSES = ['draft', 'signed', 'amended', 'voided_with_reason'] as const;
export type EncounterStatus = (typeof ENCOUNTER_STATUSES)[number];
const version = z.number().int().min(1);
/** Create (no version) or update a draft (version must match). */
export const encounterUpsertRequestSchema = z.object({ note: z.string().min(1).max(20_000), version: version.optional() }).strict();
export const encounterAddendumRequestSchema = z.object({ body: z.string().min(1).max(5_000), version }).strict();
export const encounterVoidRequestSchema = z.object({ version, reason: z.string().trim().min(3).max(500) }).strict();

export const encounterSchema = z.object({
  id: uuid,
  status: z.enum(ENCOUNTER_STATUSES),
  note: z.string(),
  version: z.number().int(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
  signedAt: isoInstant.nullable(),
  releasedAt: isoInstant.nullable(),
  voidedAt: isoInstant.nullable(),
  voidReason: z.string().nullable(),
});
export type Encounter = z.infer<typeof encounterSchema>;
export const addendumSchema = z.object({ id: uuid, body: z.string(), createdAt: isoInstant, releasedAt: isoInstant.nullable() });
export type Addendum = z.infer<typeof addendumSchema>;

export const providerEncounterViewSchema = z.object({
  appointment: z.object({
    id: uuid,
    status: z.enum(BOOKING_STATUSES),
    startsAt: isoInstant,
    endsAt: isoInstant,
    service: z.object({ name: bilingual }),
    patient: z.object({ givenName: z.string(), familyName: z.string() }),
  }),
  encounter: encounterSchema.nullable(),
  addenda: z.array(addendumSchema),
  voided: z.array(encounterSchema),
});
export type ProviderEncounterView = z.infer<typeof providerEncounterViewSchema>;

/** Patient view of an explicitly released summary: no author or internal identifiers. */
export const patientEncounterViewSchema = z.object({
  encounter: z.object({ status: z.enum(['signed', 'amended']), note: z.string(), signedAt: isoInstant, releasedAt: isoInstant }),
  addenda: z.array(z.object({ body: z.string(), createdAt: isoInstant, releasedAt: isoInstant })),
});
export type PatientEncounterView = z.infer<typeof patientEncounterViewSchema>;

// ---------- Tenant configuration (F01, Phase 4) ----------
/** Feature toggles a tenant admin may request; blocked integrations stay off server-side regardless. */
export const configFeaturesSchema = z.partialRecord(z.enum(FEATURE_FLAGS), z.boolean());
export const configDraftCreateSchema = z.object({ fromVersionId: uuid.optional() }).strict();
export const configDraftUpdateSchema = z.object({ revision: z.number().int().min(1), branding: publicBrandingSchema, features: configFeaturesSchema }).strict();
export const configPublishSchema = z.object({ expectedPublishedVersion: z.number().int().min(1) }).strict();
export const configVersionSchema = z.object({
  id: uuid,
  version: z.number().int(),
  status: z.enum(['draft', 'published', 'archived']),
  revision: z.number().int(),
  createdAt: isoInstant,
  publishedAt: isoInstant.nullable(),
  branding: publicBrandingSchema,
  features: configFeaturesSchema,
  contrast: z.array(z.object({ pair: z.string(), ratio: z.number() })),
});
export type ConfigVersion = z.infer<typeof configVersionSchema>;
export const adminConfigViewSchema = z.object({ published: configVersionSchema, versions: z.array(configVersionSchema) });
export type AdminConfigView = z.infer<typeof adminConfigViewSchema>;

// ---------- Domains (F01, Phase 4) ----------
export const DOMAIN_SURFACES = ['patient', 'provider', 'admin'] as const;
export const domainClaimSchema = z.object({ hostname: z.string().min(1).max(260), surface: z.enum(DOMAIN_SURFACES) }).strict();
export const domainSchema = z.object({
  id: uuid,
  hostname: z.string(),
  surface: z.enum(DOMAIN_SURFACES),
  status: z.enum(['pending', 'verified', 'revoked']),
  isPrimary: z.boolean(),
  verifiedAt: isoInstant.nullable(),
  tlsVerifiedAt: isoInstant.nullable(),
});
export type Domain = z.infer<typeof domainSchema>;
/** Returned once at claim time: the TXT record to publish. Only its SHA-256 is stored. */
export const domainClaimResponseSchema = domainSchema.extend({ txt: z.object({ name: z.string(), value: z.string() }) });
export const domainVerifyResponseSchema = z.object({ status: z.enum(['pending', 'verified', 'revoked']), verified: z.boolean() });

// ---------- Provider onboarding (Phase 4) ----------
const bilingualRequired = z.object({ ar: z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120) }).strict();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const providerCreateSchema = z.object({ userId: uuid, displayName: bilingualRequired, specialty: bilingualRequired }).strict();
export const providerLinkSchema = z.object({ userId: uuid }).strict();
export const credentialCreateSchema = z
  .object({
    type: z.enum(['medical_license', 'specialty_certificate', 'nursing_license', 'physiotherapy_license']),
    reference: z.string().trim().min(1).max(80),
    issuingAuthority: z.string().trim().min(1).max(160),
    validFrom: isoDate,
    validUntil: isoDate.nullable(),
  })
  .strict()
  .refine((c) => c.validUntil === null || c.validUntil >= c.validFrom, 'validUntil must not be before validFrom');

// ---------- Notification preferences (F09, Phase 4) ----------
export const notificationPreferencesUpdateSchema = z
  .object({ version: z.number().int().min(1), email: z.boolean(), sms: z.boolean(), reminders: z.boolean() })
  .strict();
export const notificationPreferencesSchema = z.object({
  inApp: z.literal(true),
  email: z.boolean(),
  sms: z.boolean(),
  reminders: z.boolean(),
  version: z.number().int(),
  /** Email/SMS are recorded but not sent until an approved notification vendor exists. */
  externalChannelsAvailable: z.boolean(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

// ---------- Privacy requests (F10, Phase 4) ----------
export const PRIVACY_RESOLUTIONS = ['completed', 'completed_with_retention_exceptions', 'declined_legal_retention', 'withdrawn'] as const;
export const privacyCloseSchema = z.object({ resolution: z.enum(PRIVACY_RESOLUTIONS) }).strict();
export const privacyRequestSchema = z.object({
  id: uuid,
  kind: z.literal('erasure'),
  status: z.enum(['received', 'acknowledged', 'closed']),
  createdAt: isoInstant,
  acknowledgedAt: isoInstant.nullable(),
  closedAt: isoInstant.nullable(),
  resolution: z.enum(PRIVACY_RESOLUTIONS).nullable(),
});
export type PrivacyRequest = z.infer<typeof privacyRequestSchema>;

// ---------- Branches / clinics (D-22) ----------
export const BRANCH_STATUSES = ['active', 'inactive'] as const;
export const branchSchema = z.object({
  id: uuid,
  code: z.string(),
  name: bilingual,
  address: z.object({ ar: z.string().nullable(), en: z.string().nullable() }),
  phone: z.string().nullable(),
  isDefault: z.boolean(),
  status: z.enum(BRANCH_STATUSES),
  version: z.number().int(),
});
export type Branch = z.infer<typeof branchSchema>;
const optionalText = z.string().trim().max(300).nullable().optional();
export const branchCreateSchema = z
  .object({
    code: z.string().regex(/^[a-z0-9-]{2,40}$/),
    name: bilingualRequired,
    address: z.object({ ar: optionalText, en: optionalText }).strict().optional(),
    phone: z.string().regex(/^\+?[0-9 ]{6,20}$/).nullable().optional(),
  })
  .strict();
export const branchUpdateSchema = z
  .object({
    version: z.number().int().min(1),
    name: bilingualRequired.optional(),
    address: z.object({ ar: optionalText, en: optionalText }).strict().optional(),
    phone: z.string().regex(/^\+?[0-9 ]{6,20}$/).nullable().optional(),
    status: z.enum(BRANCH_STATUSES).optional(),
  })
  .strict();

// ---------- Patient search for HCPs and admins (D-23) ----------
export const patientSearchQuerySchema = z.object({ q: z.string().trim().min(2).max(60) }).strict();
export const patientSearchResultSchema = z.object({ id: uuid, givenName: z.string(), familyName: z.string() });
export type PatientSearchResult = z.infer<typeof patientSearchResultSchema>;

// ---------- Clinical-owner release acceptance (D-24) ----------
const releaseText = z.object({ ar: z.string().min(1).max(500), en: z.string().min(1).max(500) }).strict();
/** The manifest the deployment pipeline publishes with a release: summary and the open blockers, in both languages. */
export const releaseManifestSchema = z
  .object({ summary: releaseText, blockers: z.array(z.object({ id: z.string().regex(/^[A-Z]{1,4}-[0-9]{1,4}$/), title: releaseText }).strict()).max(50) })
  .strict();
export type ReleaseManifest = z.infer<typeof releaseManifestSchema>;
export const releaseAcceptSchema = z
  .object({ releaseId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/), statementVersion: z.string().regex(/^[a-z0-9.-]{1,20}$/) })
  .strict();
/** Why the signed-in person cannot accept right now (shown on the licence screen). */
export const RELEASE_BLOCKERS = ['NO_RELEASE', 'ROLE', 'LICENCE', 'STEP_UP', 'ALREADY_ACCEPTED'] as const;
export interface ReleaseView {
  release: ({ id: string } & ReleaseManifest) | null;
  acceptance: { releaseId: string; statementVersion: string; acceptedAt: string } | null;
  licence: { status: string; validUntil: string | null; issuingAuthority: string } | null;
  statementVersion: string;
  canAccept: boolean;
  blockedBy?: (typeof RELEASE_BLOCKERS)[number];
}
