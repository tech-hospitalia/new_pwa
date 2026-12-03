import { describe, expect, it } from 'vitest';
import { BOOKING_TRANSITIONS, can, canTransition, isRole, ROLES } from './index.js';

describe('role permissions', () => {
  it('tenant admin has no automatic clinical access', () => {
    expect(can(['tenant_admin'], 'patient.read_assigned_clinical')).toBe(false);
    expect(can(['tenant_admin'], 'encounter.write_assigned')).toBe(false);
    expect(can(['tenant_admin'], 'tenant.configure')).toBe(true);
  });
  it('patient cannot configure tenant or read other clinical data', () => {
    expect(can(['patient'], 'tenant.configure')).toBe(false);
    expect(can(['patient'], 'patient.read_assigned_clinical')).toBe(false);
  });
  it('auditor is read-only audit', () => {
    expect(can(['auditor'], 'audit.read_scoped')).toBe(true);
    expect(can(['auditor'], 'booking.operate')).toBe(false);
  });
  it('empty role set denies everything', () => {
    expect(can([], 'profile.read_own')).toBe(false);
  });
  it('rejects unknown roles', () => {
    expect(isRole('platform_admin')).toBe(false);
    expect(ROLES.every(isRole)).toBe(true);
  });
});

describe('booking transitions', () => {
  it('terminal states have no exits', () => {
    for (const s of ['completed', 'cancelled', 'no_show', 'expired'] as const) {
      expect(BOOKING_TRANSITIONS[s]).toHaveLength(0);
    }
  });
  it('cannot complete directly from confirmed', () => {
    expect(canTransition(BOOKING_TRANSITIONS, 'confirmed', 'completed')).toBe(false);
    expect(canTransition(BOOKING_TRANSITIONS, 'slot_held', 'confirmed')).toBe(true);
  });

  it('D-23: only clinicians and tenant admins may search patients by name', () => {
    expect(can(['provider'], 'patient.search')).toBe(true);
    expect(can(['tenant_admin'], 'patient.search')).toBe(true);
    for (const role of ['patient', 'scheduler', 'billing', 'clinical_supervisor', 'auditor'] as const) expect(can([role], 'patient.search')).toBe(false);
  });

  it('D-24: only a clinical supervisor accepts a release; tenant admins may only view it', () => {
    expect(can(['clinical_supervisor'], 'release.accept')).toBe(true);
    expect(can(['clinical_supervisor'], 'release.view')).toBe(true);
    expect(can(['tenant_admin'], 'release.view')).toBe(true);
    expect(can(['tenant_admin'], 'release.accept')).toBe(false);
    for (const role of ['patient', 'provider', 'scheduler', 'billing', 'auditor'] as const) {
      expect(can([role], 'release.view')).toBe(false);
      expect(can([role], 'release.accept')).toBe(false);
    }
  });
});
