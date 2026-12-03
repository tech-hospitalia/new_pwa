import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import {
  encounterAddendumRequestSchema,
  encounterUpsertRequestSchema,
  encounterVoidRequestSchema,
  versionedRequestSchema,
  type BookingStatus,
  type Encounter,
  type ProviderEncounterView,
} from '@hl/contracts';
import type { Request } from 'express';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import type { Actor } from '../../http/context.js';
import { requirePermission } from '../identity/index.js';
import { enqueue, type Topic } from '../notifications/index.js';
import { addendaOf, encounterById, guardedEncounter, liveEncounter, voidedEncounters, type EncounterRow } from './encounter-read-model.js';

/** Booking states in which the visit has started, so a note may be written (ADR-0011). */
const WRITABLE_BOOKING: readonly BookingStatus[] = ['checked_in', 'in_progress', 'service_delivered', 'completed'];

/** Assigned clinician's booking only (explicit predicate in addition to RLS). */
const SQL_BOOKING = `SELECT b.id, b.status, b.starts_at, b.ends_at, s.name_ar, s.name_en, pt.given_name, pt.family_name, pt.user_id AS patient_user_id
  FROM app.bookings b
  JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
  JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
  WHERE b.id = $1 AND b.provider_id = app.current_provider_id()`;
const SQL_BOOKING_FOR_UPDATE = `SELECT b.id, b.status, b.starts_at, b.ends_at, s.name_ar, s.name_en, pt.given_name, pt.family_name, pt.user_id AS patient_user_id
  FROM app.bookings b
  JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
  JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
  WHERE b.id = $1 AND b.provider_id = app.current_provider_id() FOR UPDATE OF b`;

interface BookingCtx {
  id: string;
  status: BookingStatus;
  starts_at: Date;
  ends_at: Date;
  name_ar: string;
  name_en: string;
  given_name: string;
  family_name: string;
  patient_user_id: string;
}

interface WriteCtx {
  tx: Tx;
  actor: Actor;
  tenantId: string;
  booking: BookingCtx;
  audit: (action: string) => Promise<void>;
  notify: (topic: Topic, version: number) => Promise<void>;
}

/**
 * Clinical encounters on the provider host. Only the booking's assigned clinician reaches any row (RLS + explicit predicate);
 * other clinicians and unknown IDs get the same 404. Note text never enters audit, outbox, logs or URLs.
 */
@Controller('api/v1/provider/appointments/:id/encounter')
@Surface('provider')
export class EncountersController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  async view(@Req() req: Request, @Param('id') id: string): Promise<ProviderEncounterView> {
    return this.run(req, id, false, async ({ tx, booking, audit }) => {
      const live = await liveEncounter(tx, id);
      await audit('encounter.view');
      return {
        appointment: {
          id: booking.id,
          status: booking.status,
          startsAt: booking.starts_at.toISOString(),
          endsAt: booking.ends_at.toISOString(),
          service: { name: { ar: booking.name_ar, en: booking.name_en } },
          patient: { givenName: booking.given_name, familyName: booking.family_name },
        },
        encounter: live ? await encounterById(tx, live.id) : null,
        addenda: live ? await addendaOf(tx, live.id) : [],
        voided: await voidedEncounters(tx, id),
      };
    });
  }

  /** Create the draft (no version) or update it (version must match: stale tabs are rejected, never overwritten). */
  @Put()
  @HttpCode(200)
  async upsert(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(encounterUpsertRequestSchema, body);
    return this.run(req, id, true, async ({ tx, actor, booking, audit }) => {
      const live = await liveEncounter(tx, id, true);
      if (!live) {
        if (input.version !== undefined) throw new ApiError('STALE_VERSION');
        if (!WRITABLE_BOOKING.includes(booking.status)) throw new ApiError('INVALID_TRANSITION');
        const r = await tx.query<{ id: string }>(
          `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note)
           SELECT b.tenant_id, b.id, b.patient_id, b.provider_id, $2, $3 FROM app.bookings b WHERE b.id = $1 RETURNING id`,
          [id, actor.userId, input.note],
        );
        await audit('encounter.draft');
        return encounterById(tx, r.rows[0]!.id);
      }
      requireVersion(live, input.version);
      if (live.status !== 'draft') throw new ApiError('INVALID_TRANSITION');
      await tx.query(`UPDATE app.encounters SET note = $2, version = version + 1, updated_at = now() WHERE id = $1`, [live.id, input.note]);
      await audit('encounter.draft');
      return encounterById(tx, live.id);
    });
  }

  @Post('sign')
  @HttpCode(200)
  async sign(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(versionedRequestSchema, body);
    return this.transition(req, id, input.version, ['draft'], async ({ tx, actor, audit }, live) => {
      await tx.query(
        `UPDATE app.encounters SET status = 'signed', signed_at = now(), signed_by = $2, version = version + 1, updated_at = now() WHERE id = $1`,
        [live.id, actor.userId],
      );
      await audit('encounter.sign');
    });
  }

  /** D2: explicit, one-time release of the signed note to the patient. Never withdrawn. */
  @Post('release')
  @HttpCode(200)
  async release(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(versionedRequestSchema, body);
    return this.transition(req, id, input.version, ['signed', 'amended'], async ({ tx, actor, audit, notify }, live) => {
      if (live.released_at) throw new ApiError('INVALID_TRANSITION');
      await tx.query(
        `UPDATE app.encounters SET released_at = now(), released_by = $2, version = version + 1, updated_at = now() WHERE id = $1`,
        [live.id, actor.userId],
      );
      await audit('encounter.release');
      await notify('encounter.released', live.version + 1);
    });
  }

  @Post('addenda')
  @HttpCode(200)
  async addendum(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(encounterAddendumRequestSchema, body);
    return this.transition(req, id, input.version, ['signed', 'amended'], async ({ tx, actor, tenantId, audit }, live) => {
      await tx.query(`INSERT INTO app.encounter_addenda (tenant_id, encounter_id, author_user_id, body) VALUES ($1, $2, $3, $4)`, [
        tenantId,
        live.id,
        actor.userId,
        input.body,
      ]);
      await tx.query(`UPDATE app.encounters SET status = 'amended', version = version + 1, updated_at = now() WHERE id = $1`, [live.id]);
      await audit('encounter.addendum');
    });
  }

  /** D2: each addendum is released explicitly, and only after the note itself was released. */
  @Post('addenda/:addendumId/release')
  @HttpCode(200)
  async releaseAddendum(@Req() req: Request, @Param('id') id: string, @Param('addendumId') addendumId: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(versionedRequestSchema, body);
    if (!uuid.safeParse(addendumId).success) throw new ApiError('NOT_FOUND');
    return this.transition(req, id, input.version, ['signed', 'amended'], async ({ tx, actor, audit, notify }, live) => {
      const a = await tx.query<{ released_at: Date | null }>(
        'SELECT released_at FROM app.encounter_addenda WHERE id = $1 AND encounter_id = $2 FOR UPDATE',
        [addendumId, live.id],
      );
      if (!a.rows[0]) throw new ApiError('NOT_FOUND');
      if (!live.released_at || a.rows[0].released_at) throw new ApiError('INVALID_TRANSITION');
      await tx.query('UPDATE app.encounter_addenda SET released_at = now(), released_by = $2 WHERE id = $1', [addendumId, actor.userId]);
      await tx.query('UPDATE app.encounters SET version = version + 1, updated_at = now() WHERE id = $1', [live.id]);
      await audit('encounter.addendum_release');
      await notify('encounter.addendum_released', live.version + 1);
    });
  }

  /** D1: an erroneous signed note is voided with a reason; the original stays for the record and a new note may follow. */
  @Post('void')
  @HttpCode(200)
  async void(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Encounter> {
    const input = parse(encounterVoidRequestSchema, body);
    return this.transition(req, id, input.version, ['signed', 'amended'], async ({ tx, actor, audit }, live) => {
      await tx.query(
        `UPDATE app.encounters SET status = 'voided_with_reason', void_reason = $2, voided_at = now(), voided_by = $3,
           version = version + 1, updated_at = now() WHERE id = $1`,
        [live.id, input.reason, actor.userId],
      );
      await audit('encounter.void');
    });
  }

  private async transition(
    req: Request,
    id: string,
    version: number,
    from: readonly EncounterRow['status'][],
    apply: (c: WriteCtx, live: EncounterRow) => Promise<void>,
  ): Promise<Encounter> {
    return this.run(req, id, true, async (c) => {
      const live = await liveEncounter(c.tx, id, true);
      if (!live) throw new ApiError('INVALID_TRANSITION');
      requireVersion(live, version);
      if (!from.includes(live.status)) throw new ApiError('INVALID_TRANSITION');
      await apply(c, live);
      return encounterById(c.tx, live.id);
    });
  }

  private async run<T>(req: Request, id: string, write: boolean, fn: (c: WriteCtx) => Promise<T>): Promise<T> {
    const actor = await requirePermission(req, this.db, 'encounter.write_assigned', 'encounter');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const tenantId = req.tenant!.id;
    return guardedEncounter(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query<BookingCtx>(write ? SQL_BOOKING_FOR_UPDATE : SQL_BOOKING, [id]);
        const booking = r.rows[0];
        if (!booking) throw new ApiError('NOT_FOUND');
        const ctx: WriteCtx = {
          tx,
          actor,
          tenantId,
          booking,
          audit: (action) =>
            auditTx(tx, { tenantId, actorUserId: actor.userId, action, resourceType: 'encounter', resourceId: id, result: 'allowed', correlationId: req.correlationId! }),
          notify: (topic, v) =>
            enqueue(tx, tenantId, topic, { bookingId: id, patientUserId: booking.patient_user_id, startsAt: booking.starts_at.toISOString(), version: v }),
        };
        return fn(ctx);
      }),
    );
  }
}

function requireVersion(live: EncounterRow, version: number | undefined): void {
  if (version === undefined || live.version !== version) throw new ApiError('STALE_VERSION');
}
