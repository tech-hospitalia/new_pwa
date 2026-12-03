import { ArgumentsHost, Catch, HttpException, type ExceptionFilter } from '@nestjs/common';
import type { ErrorCode } from '@hl/contracts';
import type { Request, Response } from 'express';
import { errorFields, log } from './log.js';

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 422,
  CSRF_FAILED: 403,
  FEATURE_DISABLED: 503,
  TENANT_UNAVAILABLE: 503,
  BAD_REQUEST: 400,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  CONSENT_REQUIRED: 403,
  SLOT_UNAVAILABLE: 409,
  IDEMPOTENCY_MISMATCH: 422,
  STALE_VERSION: 409,
  INVALID_TRANSITION: 409,
  POLICY_WINDOW: 409,
  HOLD_LIMIT: 429,
  RELEASE_MISMATCH: 409,
  // Signed in, but not recently enough for this action (D-24 step-up); 403 so clients do not treat it as signed out.
  STEP_UP_REQUIRED: 403,
  LICENCE_NOT_VALID: 403,
  // ADR-0015 slice 2: the IdP authenticated the person, but this account is locked on this tenant (sign-in rate); a tenant admin can unlock.
  ACCOUNT_LOCKED: 403,
};

/** Maps PostgreSQL errors raised by constraints, triggers and definer functions to stable API codes. */
export function fromPg(e: unknown): ApiError | null {
  const code = (e as { code?: string } | null)?.code;
  if (code === '23P01') return new ApiError('SLOT_UNAVAILABLE'); // exclusion constraint: overlapping booking
  if (code === '42501') return new ApiError('FORBIDDEN'); // RLS WITH CHECK, immutability trigger, definer authorization
  if (code === 'P0002' || code === '23503') return new ApiError('NOT_FOUND');
  if (code === '23505') return new ApiError('CONFLICT');
  // Deadlock / serialization failure that was not retried: a concurrency conflict, never an internal error.
  if (code === '40P01' || code === '40001') return new ApiError('CONFLICT');
  if (code === '22P02') return new ApiError('VALIDATION_FAILED');
  return null;
}

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
  ) {
    super(code);
  }
  get status(): number {
    return STATUS[this.code];
  }
}

export function sendError(req: Request, res: Response, code: ErrorCode): void {
  res.status(STATUS[code]).set('Cache-Control', 'no-store').json({ error: { code, correlationId: req.correlationId ?? 'none' } });
}

/** Maps every error to the stable, non-enumerating envelope. Internal details are logged, never returned. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    if (exception instanceof ApiError) {
      sendError(req, res, exception.code);
      return;
    }
    const mapped = fromPg(exception);
    if (mapped) {
      sendError(req, res, mapped.code);
      return;
    }
    if (exception instanceof HttpException) {
      const s = exception.getStatus();
      const code: ErrorCode = s === 404 ? 'NOT_FOUND' : s === 413 || s === 400 ? 'BAD_REQUEST' : s >= 500 ? 'INTERNAL' : 'BAD_REQUEST';
      sendError(req, res, code);
      return;
    }
    log('error', 'unhandled_error', { correlationId: req.correlationId, ...errorFields(exception) });
    sendError(req, res, 'INTERNAL');
  }
}
