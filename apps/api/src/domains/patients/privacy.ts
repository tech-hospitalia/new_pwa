import type { PrivacyRequest } from '@hl/contracts';
import type { Tx } from '../../db/database.js';

export interface PrivacyRow {
  id: string;
  kind: 'erasure';
  status: PrivacyRequest['status'];
  created_at: Date;
  acknowledged_at: Date | null;
  closed_at: Date | null;
  resolution: PrivacyRequest['resolution'];
}
export const PRIVACY_COLS = 'r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution';
const iso = (d: Date | null) => (d ? d.toISOString() : null);
export const toPrivacyRequest = (r: PrivacyRow): PrivacyRequest => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  acknowledgedAt: iso(r.acknowledged_at),
  closedAt: iso(r.closed_at),
  resolution: r.resolution,
});

/**
 * ADR-0018 §3: the patients domain owns `privacy_requests`. The admin handling (acknowledge, close) calls these inside its own
 * transaction after checking the permission and the current state.
 */
export async function acknowledgePrivacyRequest(tx: Tx, id: string, userId: string): Promise<void> {
  await tx.query(`UPDATE app.privacy_requests SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2, version = version + 1 WHERE id = $1`, [id, userId]);
}

export async function closePrivacyRequest(tx: Tx, id: string, userId: string, resolution: NonNullable<PrivacyRequest['resolution']>): Promise<void> {
  await tx.query(
    `UPDATE app.privacy_requests SET status = 'closed', closed_at = now(), closed_by = $2, resolution = $3::app.privacy_request_resolution, version = version + 1 WHERE id = $1`,
    [id, userId, resolution],
  );
}
