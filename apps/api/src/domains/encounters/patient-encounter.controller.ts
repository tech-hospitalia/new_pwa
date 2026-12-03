import { Controller, Get, Inject, Param, Req } from '@nestjs/common';
import type { PatientEncounterView } from '@hl/contracts';
import type { Request } from 'express';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { addendaOf, guardedEncounter, liveEncounter } from './encounter-read-model.js';

/** Patient view of an explicitly released visit summary (D2). Drafts, unreleased and voided notes are indistinguishable: 404. */
@Controller('api/v1/appointments/:id/encounter')
@Surface('patient')
export class PatientEncounterController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  async view(@Req() req: Request, @Param('id') id: string): Promise<PatientEncounterView> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'encounter');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const tenantId = req.tenant!.id;
    return guardedEncounter(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const own = await tx.query('SELECT 1 FROM app.bookings WHERE id = $1 AND patient_id = app.current_patient_id()', [id]);
        const e = own.rows[0] ? await liveEncounter(tx, id) : undefined;
        if (!e || !e.released_at || !e.signed_at || (e.status !== 'signed' && e.status !== 'amended')) throw new ApiError('NOT_FOUND');
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'encounter.patient_view', resourceType: 'encounter', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        const addenda = await addendaOf(tx, e.id, true);
        return {
          encounter: { status: e.status, note: e.note, signedAt: e.signed_at.toISOString(), releasedAt: e.released_at.toISOString() },
          addenda: addenda.map((a) => ({ body: a.body, createdAt: a.createdAt, releasedAt: a.releasedAt! })),
        };
      }),
    );
  }
}
