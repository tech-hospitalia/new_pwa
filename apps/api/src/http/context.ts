import type { Role } from '@hl/domain';

export interface ResolvedTenant {
  id: string;
  slug: string;
  status: 'provisioning' | 'active' | 'suspended';
  hostname: string;
  origin: string;
  surface: 'patient' | 'provider' | 'admin';
}

export interface Actor {
  userId: string;
  sessionId: string;
  roles: Role[];
  /** When this session signed in. Every sign-in forces a fresh IdP login, so this is the last authentication (D-24 step-up). */
  authenticatedAt: Date;
}

declare module 'express-serve-static-core' {
  interface Request {
    correlationId?: string;
    /** R-27: the client address for throttling — the BFF-signed client IP when trusted, else the TCP peer. */
    clientIp?: string | undefined;
    tenant?: ResolvedTenant;
    actor?: Actor;
    csrfHash?: string;
    csrfToken?: string;
  }
}
