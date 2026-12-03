import { healthz } from '@hl/web-bff/health';

// Load-balancer health check (ADR-0014 §10): tenant-less, never cached, no API call.
export const dynamic = 'force-dynamic';
export function GET(): Response {
  return healthz();
}
