/**
 * E-13 (ADR-0014 §10): ALB target-group health check for a web app. The ALB sends the target's IP as Host, so this answers without
 * resolving a tenant, and it does not call the API: an API outage must not take every web target out of rotation. No tenant data.
 */
export function healthz(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
}
