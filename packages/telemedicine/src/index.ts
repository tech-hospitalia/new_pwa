/**
 * Telemedicine port (CLAUDE.md §8). Only the contract exists. The Stream adapter is NOT implemented because the
 * Stream sandbox is unreachable and uncredentialed (ADR-0005). There is deliberately no mock adapter that could be
 * mistaken for runtime success.
 */
export type VideoSessionState =
  | 'not_provisioned'
  | 'ready'
  | 'waiting'
  | 'admitted'
  | 'connecting'
  | 'active'
  | 'reconnecting'
  | 'ended'
  | 'failed'
  | 'cancelled'
  | 'no_show';

export const TERMINAL_VIDEO_STATES: readonly VideoSessionState[] = ['ended', 'failed', 'cancelled', 'no_show'];

export interface ProvisionCallInput {
  tenantId: string;
  appointmentId: string;
  attempt: number;
}

export interface TelemedicineProvider {
  /** Idempotent: same (tenant, appointment, attempt) yields the same opaque call reference. */
  provisionCall(input: ProvisionCallInput): Promise<{ callRef: string }>;
  issueUserToken(input: { tenantId: string; opaqueUserId: string; ttlSeconds: number }): Promise<{ token: string; expiresAt: string }>;
  admitParticipant(input: { callRef: string; opaqueUserId: string }): Promise<void>;
  endCall(input: { callRef: string }): Promise<void>;
}

export class TelemedicineUnavailableError extends Error {
  readonly code = 'FEATURE_DISABLED' as const;
  constructor(reason: string) {
    super(`Telemedicine unavailable: ${reason}`);
  }
}

/** Returns whether a real provider can be constructed. Currently always false (no adapter, no credentials). */
export function telemedicineAvailability(env: { STREAM_API_KEY?: string | undefined; STREAM_API_SECRET?: string | undefined }): {
  available: false;
  reason: string;
} {
  const hasCreds = Boolean(env.STREAM_API_KEY && env.STREAM_API_SECRET);
  return {
    available: false,
    reason: hasCreds ? 'adapter not implemented (BLOCKED: Stream docs/sandbox unreachable)' : 'Stream credentials not configured',
  };
}
