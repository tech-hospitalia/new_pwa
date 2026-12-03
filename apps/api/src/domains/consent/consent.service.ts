import { CONSENT_PURPOSES, REQUIRED_CONSENTS, type ConsentPurpose, type ConsentState } from '@hl/contracts';
import type { PublicBranding } from '@hl/tenant-config';
import type { Tx } from '../../db/database.js';

/** Current version per purpose comes from the published tenant legal notices; never from the client. */
export function currentVersions(b: PublicBranding): Record<ConsentPurpose, string> {
  return {
    privacy_notice: b.legal.privacyVersion,
    terms_of_use: b.legal.termsVersion,
    clinical_processing: b.legal.privacyVersion,
    marketing: b.legal.privacyVersion,
  };
}

export async function consentState(tx: Tx, tenantId: string, userId: string, b: PublicBranding): Promise<ConsentState> {
  const r = await tx.query<{ purpose: ConsentPurpose; version: string; decision: 'granted' | 'withdrawn' }>(
    `SELECT DISTINCT ON (purpose) purpose, version, decision FROM app.consents
     WHERE tenant_id = $1 AND user_id = $2 ORDER BY purpose, decided_at DESC, id DESC`,
    [tenantId, userId],
  );
  const latest = new Map(r.rows.map((x) => [x.purpose, x]));
  const versions = currentVersions(b);
  const purposes = CONSENT_PURPOSES.map((purpose) => {
    const l = latest.get(purpose);
    const required = REQUIRED_CONSENTS.includes(purpose);
    return {
      purpose,
      required,
      currentVersion: versions[purpose],
      decision: l?.decision ?? null,
      decidedVersion: l?.version ?? null,
      upToDate: l?.decision === 'granted' && l.version === versions[purpose],
    };
  });
  return { purposes, bookingAllowed: purposes.filter((p) => p.required).every((p) => p.upToDate) };
}
