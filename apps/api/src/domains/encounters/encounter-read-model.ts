import type { Addendum, Encounter, EncounterStatus } from '@hl/contracts';
import type { Tx } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';

export interface EncounterRow {
  id: string;
  status: EncounterStatus;
  note: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  signed_at: Date | null;
  released_at: Date | null;
  voided_at: Date | null;
  void_reason: string | null;
}

const SQL_LIVE = `SELECT id, status, note, version, created_at, updated_at, signed_at, released_at, voided_at, void_reason
  FROM app.encounters WHERE booking_id = $1 AND status <> 'voided_with_reason'`;
const SQL_LIVE_FOR_UPDATE = `SELECT id, status, note, version, created_at, updated_at, signed_at, released_at, voided_at, void_reason
  FROM app.encounters WHERE booking_id = $1 AND status <> 'voided_with_reason' FOR UPDATE`;
const SQL_VOIDED = `SELECT id, status, note, version, created_at, updated_at, signed_at, released_at, voided_at, void_reason
  FROM app.encounters WHERE booking_id = $1 AND status = 'voided_with_reason' ORDER BY voided_at, id`;
const SQL_BY_ID = `SELECT id, status, note, version, created_at, updated_at, signed_at, released_at, voided_at, void_reason
  FROM app.encounters WHERE id = $1`;
const SQL_ADDENDA = `SELECT id, body, created_at, released_at FROM app.encounter_addenda WHERE encounter_id = $1 ORDER BY created_at, id`;
const SQL_ADDENDA_RELEASED = `SELECT id, body, created_at, released_at FROM app.encounter_addenda
  WHERE encounter_id = $1 AND released_at IS NOT NULL ORDER BY created_at, id`;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toEncounter(r: EncounterRow): Encounter {
  return {
    id: r.id,
    status: r.status,
    note: r.note,
    version: r.version,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    signedAt: iso(r.signed_at),
    releasedAt: iso(r.released_at),
    voidedAt: iso(r.voided_at),
    voidReason: r.void_reason,
  };
}

/** The one live (non-voided) note of a booking; RLS limits rows to the assigned clinician or released patient view. */
export async function liveEncounter(tx: Tx, bookingId: string, forUpdate = false): Promise<EncounterRow | undefined> {
  const r = await tx.query<EncounterRow>(forUpdate ? SQL_LIVE_FOR_UPDATE : SQL_LIVE, [bookingId]);
  return r.rows[0];
}

export async function voidedEncounters(tx: Tx, bookingId: string): Promise<Encounter[]> {
  const r = await tx.query<EncounterRow>(SQL_VOIDED, [bookingId]);
  return r.rows.map(toEncounter);
}

export async function encounterById(tx: Tx, id: string): Promise<Encounter> {
  const r = await tx.query<EncounterRow>(SQL_BY_ID, [id]);
  return toEncounter(r.rows[0]!);
}

export async function addendaOf(tx: Tx, encounterId: string, releasedOnly = false): Promise<Addendum[]> {
  const r = await tx.query<{ id: string; body: string; created_at: Date; released_at: Date | null }>(
    releasedOnly ? SQL_ADDENDA_RELEASED : SQL_ADDENDA,
    [encounterId],
  );
  return r.rows.map((a) => ({ id: a.id, body: a.body, createdAt: a.created_at.toISOString(), releasedAt: iso(a.released_at) }));
}

/** Immutability triggers raise P0001: report them as an invalid transition; everything else uses the shared mapping. */
export async function guardedEncounter<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'P0001') throw new ApiError('INVALID_TRANSITION');
    throw fromPg(e) ?? e;
  }
}
