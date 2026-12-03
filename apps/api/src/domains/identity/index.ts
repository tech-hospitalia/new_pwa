/** Public API of the identity domain. Other domains must import from here only. */
export { AuthController } from './auth.controller.js';
export { MeController } from './me.controller.js';
export { OidcService } from './oidc.js';
export { requireActor, requirePermission, requireTenant } from './guards.js';
export { cookieName, createSession, deriveCsrf, loadSession, retirePresentedSession, revokeSession, safeEqualHex, sha256, SESSION_LIMITS, type Surface } from './sessions.js';
