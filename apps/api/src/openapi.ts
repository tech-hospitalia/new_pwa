/**
 * OpenAPI 3.1 document generated from the same Zod schemas the API validates with (single source of truth).
 * `pnpm --filter @hl/api openapi` writes docs/openapi.json; a unit test asserts every registered route is documented.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '@hl/contracts';
import { z } from 'zod';

type Method = 'get' | 'post' | 'put' | 'patch';
interface Op {
  summary: string;
  surface: 'any' | 'patient' | 'provider' | 'admin' | 'none';
  auth: boolean;
  body?: z.ZodType;
  response?: z.ZodType;
  idempotent?: boolean;
  status?: number;
}

const js = (s: z.ZodType) => z.toJSONSchema(s, { unrepresentable: 'any', io: 'input' });

export const ROUTES: Record<string, Partial<Record<Method, Op>>> = {
  '/api/v1/health': { get: { summary: 'Database check (no tenant); kept for the local stack and CI', surface: 'none', auth: false } },
  '/api/v1/health/live': { get: { summary: 'Load-balancer liveness: the process answers; never touches the database (no tenant, E-13)', surface: 'none', auth: false } },
  '/api/v1/release/status': { get: { summary: 'D-47: may this tenant\'s PWA update to the release under review (accepted by its clinical owner)? One boolean, no session', surface: 'any', auth: false } },
  '/api/v1/health/ready': { get: { summary: 'Load-balancer readiness: database reachable and not shutting down, else 503 (no tenant, E-13)', surface: 'none', auth: false } },
  '/api/v1/tenants/current': { get: { summary: 'Public branding and effective features of the verified host', surface: 'any', auth: false, response: C.currentTenantResponseSchema } },
  '/api/v1/auth/login': { get: { summary: 'Start OIDC code+PKCE flow (302 to IdP)', surface: 'any', auth: false, status: 302 } },
  '/api/v1/auth/callback': { get: { summary: 'OIDC callback; creates tenant+surface-bound session (302)', surface: 'any', auth: false, status: 302 } },
  '/api/v1/auth/logout': { post: { summary: 'Revoke session, clear cookie and site data', surface: 'any', auth: true, status: 204 } },
  '/api/v1/me': { get: { summary: 'Current user, roles, own patient profile, CSRF token', surface: 'any', auth: true, response: C.meResponseSchema } },
  '/api/v1/patients/me': {
    post: { summary: 'Create own minimum patient profile', surface: 'patient', auth: true, body: C.createPatientRequestSchema, status: 201 },
    patch: { summary: 'Edit own minimum profile (version must match)', surface: 'patient', auth: true, body: C.updatePatientRequestSchema, response: C.patientProfileSchema },
  },
  '/api/v1/patients/me/export': { get: { summary: 'Download own data as JSON (released clinical summaries only; rate-limited; audited)', surface: 'patient', auth: true } },
  '/api/v1/patients/me/erasure-requests': {
    get: { summary: 'Own erasure requests', surface: 'patient', auth: true },
    post: { summary: 'File an erasure request (one open at a time)', surface: 'patient', auth: true, response: C.privacyRequestSchema, status: 201 },
  },
  '/api/v1/provider/patients/search': { post: { summary: "Find patients by name (in the body, never the URL) within the clinician's care relationships; names only; audited (D-23, D-35)", surface: 'provider', auth: true } },
  '/api/v1/services': { get: { summary: 'Bilingual catalog (enabled modalities, bookable providers only)', surface: 'patient', auth: false } },
  '/api/v1/branches': { get: { summary: "This tenant's active branches/clinics (D-22)", surface: 'patient', auth: false } },
  '/api/v1/services/{id}': { get: { summary: 'Service detail with verified clinicians', surface: 'patient', auth: false, response: C.serviceDetailSchema } },
  '/api/v1/services/{id}/availability': { get: { summary: 'Free slots in tenant timezone (max 14 days)', surface: 'patient', auth: false } },
  '/api/v1/consents/me': { get: { summary: 'Consent state per purpose at current versions', surface: 'patient', auth: true, response: C.consentStateSchema } },
  '/api/v1/consents': { post: { summary: 'Append consent decisions (version set by server)', surface: 'patient', auth: true, body: C.consentDecisionRequestSchema, response: C.consentStateSchema, status: 201 } },
  '/api/v1/appointments': {
    get: { summary: 'Own appointments (scope=upcoming|past, cursor)', surface: 'patient', auth: true },
    post: { summary: 'Hold a generated slot (requires Idempotency-Key)', surface: 'patient', auth: true, body: C.createAppointmentRequestSchema, response: C.appointmentSchema, idempotent: true, status: 201 },
  },
  '/api/v1/appointments/{id}': { get: { summary: 'Own appointment', surface: 'patient', auth: true, response: C.appointmentSchema } },
  '/api/v1/appointments/{id}/confirm': { post: { summary: 'Confirm a held slot (requires Idempotency-Key)', surface: 'patient', auth: true, body: C.versionedRequestSchema, response: C.appointmentSchema, idempotent: true } },
  '/api/v1/appointments/{id}/cancel': { post: { summary: 'Cancel within policy (optional Idempotency-Key: a retry replays the stored result)', surface: 'patient', auth: true, body: C.cancelRequestSchema, response: C.appointmentSchema } },
  '/api/v1/appointments/{id}/reschedule': { post: { summary: 'Move to another generated slot (optional Idempotency-Key: a retry replays the stored result)', surface: 'patient', auth: true, body: C.rescheduleRequestSchema, response: C.appointmentSchema } },
  '/api/v1/appointments/{appointmentId}/telemedicine/{action}': {
    get: { summary: 'BLOCKED (ADR-0005): always 503 FEATURE_DISABLED', surface: 'patient', auth: true, status: 503 },
    post: { summary: 'BLOCKED (ADR-0005): always 503 FEATURE_DISABLED', surface: 'patient', auth: true, status: 503 },
  },
  '/api/v1/notifications/preferences': {
    get: { summary: 'Own notification preferences (in-app always on)', surface: 'patient', auth: true, response: C.notificationPreferencesSchema },
    put: { summary: 'Update own email/SMS/reminder choices (version must match)', surface: 'patient', auth: true, body: C.notificationPreferencesUpdateSchema, response: C.notificationPreferencesSchema },
  },
  '/api/v1/notifications/me': { get: { summary: 'In-app notifications (template keys only)', surface: 'patient', auth: true } },
  '/api/v1/notifications/{id}/read': { post: { summary: 'Mark own notification read', surface: 'patient', auth: true, status: 204 } },
  '/api/v1/payments/{path}': { get: { summary: 'Payments not approved: always 503 FEATURE_DISABLED (AT11)', surface: 'any', auth: false, status: 503 } },
  '/api/v1/provider/schedule': { get: { summary: 'Assigned appointments (from, days)', surface: 'provider', auth: true } },
  '/api/v1/provider/appointments/{id}/check-in': { post: { summary: 'Check in assigned appointment', surface: 'provider', auth: true, body: C.versionedRequestSchema } },
  '/api/v1/provider/appointments/{id}/no-show': { post: { summary: 'Mark assigned appointment as no-show', surface: 'provider', auth: true, body: C.versionedRequestSchema } },
  '/api/v1/provider/appointments/{id}/encounter': {
    get: { summary: 'Assigned clinician: appointment context, live note, addenda, voided notes (audited)', surface: 'provider', auth: true, response: C.providerEncounterViewSchema },
    put: { summary: 'Create draft (no version) or update draft (version must match)', surface: 'provider', auth: true, body: C.encounterUpsertRequestSchema, response: C.encounterSchema },
  },
  '/api/v1/provider/appointments/{id}/encounter/sign': { post: { summary: 'Sign draft (text becomes immutable)', surface: 'provider', auth: true, body: C.versionedRequestSchema, response: C.encounterSchema } },
  '/api/v1/provider/appointments/{id}/encounter/release': { post: { summary: 'Explicitly release signed note to patient (once, never withdrawn)', surface: 'provider', auth: true, body: C.versionedRequestSchema, response: C.encounterSchema } },
  '/api/v1/provider/appointments/{id}/encounter/addenda': { post: { summary: 'Append attributed addendum to signed note', surface: 'provider', auth: true, body: C.encounterAddendumRequestSchema, response: C.encounterSchema } },
  '/api/v1/provider/appointments/{id}/encounter/addenda/{addendumId}/release': { post: { summary: 'Explicitly release one addendum (note must be released)', surface: 'provider', auth: true, body: C.versionedRequestSchema, response: C.encounterSchema } },
  '/api/v1/provider/appointments/{id}/encounter/void': { post: { summary: 'Void signed note with reason (original retained)', surface: 'provider', auth: true, body: C.encounterVoidRequestSchema, response: C.encounterSchema } },
  '/api/v1/appointments/{id}/encounter': { get: { summary: 'Own released visit summary and released addenda; otherwise 404', surface: 'patient', auth: true, response: C.patientEncounterViewSchema } },
  '/api/v1/admin/config': { get: { summary: 'Published configuration and version history (no secret references)', surface: 'admin', auth: true, response: C.adminConfigViewSchema } },
  '/api/v1/admin/config/drafts': { post: { summary: 'New draft copied from the published or a given version', surface: 'admin', auth: true, body: C.configDraftCreateSchema, response: C.configVersionSchema, status: 201 } },
  '/api/v1/admin/config/drafts/{id}': { put: { summary: 'Edit a draft (revision must match); returns contrast report', surface: 'admin', auth: true, body: C.configDraftUpdateSchema, response: C.configVersionSchema } },
  '/api/v1/admin/config/drafts/{id}/publish': { post: { summary: 'Publish a draft (expected published version must match; contrast must pass)', surface: 'admin', auth: true, body: C.configPublishSchema, response: C.configVersionSchema } },
  '/api/v1/admin/config/versions/{id}/rollback': { post: { summary: 'Republish an earlier version as a new version', surface: 'admin', auth: true, body: C.configPublishSchema, response: C.configVersionSchema } },
  '/api/v1/admin/domains': {
    get: { summary: 'Tenant domains and status (no verification tokens)', surface: 'admin', auth: true },
    post: { summary: 'Claim a hostname; returns the DNS TXT record once (only its SHA-256 is stored)', surface: 'admin', auth: true, body: C.domainClaimSchema, response: C.domainClaimResponseSchema, status: 201 },
  },
  '/api/v1/admin/domains/{id}/verify': { post: { summary: 'Check the DNS TXT record; pending → verified when it matches', surface: 'admin', auth: true, response: C.domainVerifyResponseSchema } },
  '/api/v1/admin/domains/{id}/revoke': { post: { summary: 'Revoke a non-primary domain (stops resolving immediately)', surface: 'admin', auth: true, response: C.domainSchema } },
  '/api/v1/admin/providers/{id}/link': { post: { summary: 'Link a clinician profile without login to a provider member', surface: 'admin', auth: true, body: C.providerLinkSchema } },
  '/api/v1/admin/providers/{id}/credentials': { post: { summary: 'Record a credential (pending until verified by another admin)', surface: 'admin', auth: true, body: C.credentialCreateSchema, status: 201 } },
  '/api/v1/admin/privacy-requests': { get: { summary: 'Data-subject requests (identity and status only)', surface: 'admin', auth: true } },
  '/api/v1/admin/privacy-requests/{id}/acknowledge': { post: { summary: 'Acknowledge a received request', surface: 'admin', auth: true, response: C.privacyRequestSchema } },
  '/api/v1/admin/privacy-requests/{id}/close': { post: { summary: 'Close with a fixed resolution (no free text)', surface: 'admin', auth: true, body: C.privacyCloseSchema, response: C.privacyRequestSchema } },
  '/api/v1/admin/tenant': { get: { summary: 'Tenant summary (domains, config versions, role counts)', surface: 'admin', auth: true } },
  '/api/v1/admin/metrics': { get: { summary: 'Operational metrics', surface: 'admin', auth: true } },
  '/api/v1/admin/accounts/locked': { get: { summary: 'Open sign-in-rate account locks on this tenant: internal user id, reason and times only (ADR-0015 slice 2)', surface: 'admin', auth: true } },
  '/api/v1/admin/accounts/{userId}/unlock': { post: { summary: 'Tenant admin lifts a sign-in-rate lock; needs a sign-in within 10 minutes (step-up); audited, allowed or denied (ADR-0015 slice 2)', surface: 'admin', auth: true } },
  '/api/v1/admin/release': { get: { summary: 'Release under clinical-owner review, its open blockers, this tenant\'s acceptance and whether the caller may accept (D-24)', surface: 'admin', auth: true } },
  '/api/v1/admin/release/accept': { post: { summary: 'Clinical supervisor accepts the release under review (verified in-date licence, sign-in within 10 minutes); append-only, audited (D-24)', surface: 'admin', auth: true } },
  '/api/v1/admin/patients/search': { post: { summary: 'Find patients by name (in the body, never the URL), tenant-wide; names only; audited without the query (D-23, D-35)', surface: 'admin', auth: true } },
  '/api/v1/admin/branches': {
    get: { summary: 'All branches of this tenant, including inactive (D-22)', surface: 'admin', auth: true },
    post: { summary: 'Create a branch (audited; codes unique per tenant)', surface: 'admin', auth: true, body: C.branchCreateSchema },
  },
  '/api/v1/admin/branches/{id}': {
    put: { summary: 'Edit or deactivate a branch (versioned; the default branch stays active)', surface: 'admin', auth: true, body: C.branchUpdateSchema },
  },
  '/api/v1/admin/services': {
    get: { summary: 'All services', surface: 'admin', auth: true },
    post: { summary: 'Create service', surface: 'admin', auth: true, body: C.adminServiceUpsertSchema, status: 201 },
  },
  '/api/v1/admin/services/{id}': { patch: { summary: 'Activate/deactivate or reprice (optimistic concurrency)', surface: 'admin', auth: true, body: C.adminServicePatchSchema } },
  '/api/v1/admin/providers': {
    get: { summary: 'Clinicians and credentials', surface: 'admin', auth: true },
    post: { summary: 'Create a pending clinician profile for a member with the provider role', surface: 'admin', auth: true, body: C.providerCreateSchema, status: 201 },
  },
  '/api/v1/admin/providers/{id}/credentials/{credentialId}/verify': { post: { summary: 'Verify or reject a credential', surface: 'admin', auth: true } },
  '/api/v1/admin/providers/{id}/availability': { put: { summary: 'Replace weekly availability rules', surface: 'admin', auth: true, body: C.adminAvailabilitySchema } },
  '/api/v1/admin/bookings': { get: { summary: 'Bookings (cursor, status filter)', surface: 'admin', auth: true } },
  '/api/v1/admin/members': { get: { summary: 'Tenant members and roles: 50 per page (cursor), optional allowlisted role filter; audited with the count only (D-7)', surface: 'admin', auth: true } },
  '/api/v1/admin/members/{userId}/roles': { post: { summary: 'Grant/revoke provider, scheduler or billing (audited; other roles are not grantable here)', surface: 'admin', auth: true, body: C.adminRoleRequestSchema } },
};

export function buildOpenApi() {
  const errorRef = { $ref: '#/components/schemas/Error' };
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [path, ops] of Object.entries(ROUTES)) {
    paths[path] = {};
    for (const [method, op] of Object.entries(ops) as [Method, Op][]) {
      const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
      if (op.idempotent) params.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,100}$' } as never });
      if (op.auth && method !== 'get') params.push({ name: 'X-CSRF-Token', in: 'header', required: true, schema: { type: 'string' } });
      paths[path][method] = {
        summary: op.summary,
        'x-surface': op.surface,
        ...(op.auth ? { security: [{ session: [] }] } : { security: [] }),
        ...(params.length ? { parameters: params } : {}),
        ...(op.body ? { requestBody: { required: true, content: { 'application/json': { schema: js(op.body) } } } } : {}),
        responses: {
          [String(op.status ?? 200)]: op.response ? { description: 'OK', content: { 'application/json': { schema: js(op.response) } } } : { description: 'OK' },
          default: { description: 'Stable, non-enumerating error', content: { 'application/json': { schema: errorRef } } },
        },
      };
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'White-label HealthTech API',
      version: '0.2.0',
      description:
        'Tenant is resolved from the verified host (never from the client). Sessions are host-only cookies bound to tenant and surface. Synthetic data only.',
    },
    servers: [{ url: 'https://{tenantHost}', variables: { tenantHost: { default: 'hospitalia.localhost' } } }],
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: '__Host-hl_sid' } },
      schemas: { Error: js(C.errorEnvelopeSchema) },
    },
    paths,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = join(dirname(fileURLToPath(import.meta.url)), '../../../docs/openapi.json');
  writeFileSync(out, JSON.stringify(buildOpenApi(), null, 2) + '\n');
  console.log(`wrote ${out}`);
}
