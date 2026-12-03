/**
 * ADR-0018 §3 (D-12): each table is written by exactly one domain, its owner. Other domains change it only through the owner's exported
 * functions (e.g. a clinician's check-in goes through scheduling's booking transition, so the state change, its history row and their
 * rules live in one place). Found by scanning the SQL in each domain's sources.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const OWNER: Record<string, string> = {
  audit_events: 'audit',
  auth_requests: 'identity',
  sessions: 'identity',
  memberships: 'identity',
  bookings: 'scheduling',
  booking_status_events: 'scheduling',
  consents: 'consent',
  encounters: 'encounters',
  encounter_addenda: 'encounters',
  notifications: 'notifications',
  notification_preferences: 'notifications',
  outbox_events: 'notifications',
  patients: 'patients',
  privacy_requests: 'patients',
  release_acceptances: 'release',
  // ADR-0015 slice 2: the admin unlock is the only runtime-role write; sign-in locks through two narrow definer functions (migration 0020).
  account_locks: 'admin',
  // Tenant configuration and catalogue administration: written by the admin domain today (moving the catalogue writes into
  // `catalog` is recorded in ADR-0018 §3 as a later step).
  availability_rules: 'admin',
  branches: 'admin',
  provider_credentials: 'admin',
  provider_services: 'admin',
  providers: 'admin',
  services: 'admin',
  tenant_config_versions: 'admin',
  tenant_domains: 'admin',
};

const ROOT = new URL('./domains/', import.meta.url).pathname;
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith('.ts') && !f.endsWith('.test.ts') ? [join(d, f)] : []));

describe('table ownership', () => {
  it('every write to a table comes from its owning domain', () => {
    const wrong: string[] = [];
    for (const f of files(ROOT)) {
      const domain = f.slice(ROOT.length).split('/')[0]!;
      for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+app\.([a-z_]+)/gi)) {
        const table = m[1]!;
        const owner = OWNER[table];
        if (owner !== domain) wrong.push(`${f.slice(ROOT.length)} writes app.${table} (owner: ${owner ?? 'unassigned'})`);
      }
    }
    expect([...new Set(wrong)].sort()).toEqual([]);
  });
});
