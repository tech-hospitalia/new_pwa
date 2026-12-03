import { All, Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { requireActor } from '../identity/index.js';

/** F07 BLOCKED (ADR-0005): authenticated callers get FEATURE_DISABLED; nothing is provisioned or simulated. */
@Controller('api/v1/appointments/:appointmentId/telemedicine')
@Surface('patient')
export class TelemedicineController {
  @All(['prepare', 'token', 'admit', 'end', 'status'])
  disabled(@Req() req: Request): never {
    requireActor(req);
    throw new ApiError('FEATURE_DISABLED');
  }
}
