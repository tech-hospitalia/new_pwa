import { All, Controller } from '@nestjs/common';
import { ApiError } from '../../http/errors.js';

/** Payments are not approved: every route fails closed, so a redirect can never confirm payment (AT11). */
@Controller('api/v1/payments')
export class PaymentsController {
  @All(['', '*path'])
  disabled(): never {
    throw new ApiError('FEATURE_DISABLED');
  }
}
