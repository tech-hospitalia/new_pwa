/**
 * Role and permission model (CLAUDE.md §4). Deny by default: a permission not listed for a role is denied.
 * Row-level scope (own record, assigned care relationship) is enforced separately by the API and PostgreSQL RLS;
 * holding a permission here is necessary but never sufficient.
 */
export const ROLES = [
  'patient',
  'provider',
  'scheduler',
  'billing',
  'tenant_admin',
  'clinical_supervisor',
  'auditor',
] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'profile.read_own',
  'profile.update_own',
  'consent.manage_own',
  'booking.manage_own',
  'schedule.read_assigned',
  'patient.read_assigned_clinical',
  'encounter.write_assigned',
  'booking.operate',
  'billing.read_minimum',
  'tenant.configure',
  'tenant.manage_roles',
  'clinical.oversight_approved',
  'audit.read_scoped',
  /** D-23: find a patient by name (admins tenant-wide; clinicians within their care relationships, enforced by RLS). */
  'patient.search',
  /** D-24: see the release under review and this tenant's acceptance (tenant admins, clinical supervisors). */
  'release.view',
  /** D-24: accept a release as the tenant's clinical owner (clinical supervisors with a verified, in-date licence). */
  'release.accept',
  /** ADR-0015 slice 2: see and lift sign-in-rate account locks on the tenant (tenant admins; step-up and audit enforced by the API). */
  'account.unlock',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Readonly<Record<Role, readonly Permission[]>> = {
  patient: ['profile.read_own', 'profile.update_own', 'consent.manage_own', 'booking.manage_own'],
  provider: ['schedule.read_assigned', 'patient.read_assigned_clinical', 'encounter.write_assigned', 'patient.search'],
  scheduler: ['booking.operate'],
  billing: ['billing.read_minimum'],
  // Tenant admin manages the tenant but has no automatic clinical access.
  tenant_admin: ['tenant.configure', 'tenant.manage_roles', 'booking.operate', 'patient.search', 'release.view', 'account.unlock'],
  clinical_supervisor: ['clinical.oversight_approved', 'release.view', 'release.accept'],
  auditor: ['audit.read_scoped'],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function permissionsFor(roles: readonly Role[]): ReadonlySet<Permission> {
  const out = new Set<Permission>();
  for (const role of roles) for (const p of MATRIX[role]) out.add(p);
  return out;
}

export function can(roles: readonly Role[], permission: Permission): boolean {
  return permissionsFor(roles).has(permission);
}

/** Generic transition guard used by every state machine (booking, video, encounter). */
export type TransitionMap<S extends string> = Readonly<Record<S, readonly S[]>>;

export function canTransition<S extends string>(map: TransitionMap<S>, from: S, to: S): boolean {
  return map[from].includes(to);
}

export const BOOKING_TRANSITIONS: TransitionMap<
  | 'draft'
  | 'slot_held'
  | 'payment_pending'
  | 'confirmed'
  | 'checked_in'
  | 'in_progress'
  | 'service_delivered'
  | 'completed'
  | 'cancelled'
  | 'no_show'
  | 'expired'
> = {
  draft: ['slot_held', 'cancelled'],
  slot_held: ['payment_pending', 'confirmed', 'expired', 'cancelled'],
  payment_pending: ['confirmed', 'expired', 'cancelled'],
  confirmed: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_progress', 'no_show', 'cancelled'],
  in_progress: ['service_delivered'],
  service_delivered: ['completed'],
  completed: [],
  cancelled: [],
  no_show: [],
  expired: [],
};

export type Surface = 'patient' | 'provider' | 'admin';

/**
 * D-50 (ADR-0013 §4, advisor decision 2026-12-02): session limits per surface — patient 30 min idle / 12 h total; clinician 15 min / 8 h
 * (D-50 amendment 2026-12-02); admin and clinical supervisor 15 min / 8 h. The API enforces them; the web apps use them for the inactivity warning.
 */
export const SESSION_LIMITS: Readonly<Record<Surface, { idleMs: number; absoluteMs: number }>> = {
  patient: { idleMs: 30 * 60_000, absoluteMs: 12 * 3_600_000 },
  provider: { idleMs: 15 * 60_000, absoluteMs: 8 * 3_600_000 },
  admin: { idleMs: 15 * 60_000, absoluteMs: 8 * 3_600_000 },
};

/** How long before the inactivity limit the workforce sites warn (D-50, WCAG 2.2 SC 2.2.1). */
export const SESSION_WARNING_MS = 2 * 60_000;
