/** Public API of the tenants domain. Other domains must import from here only. */
export { TenantsController } from './tenants.controller.js';
export { enabledModalities, tenantRuntime, type TenantRuntime } from './tenant-runtime.js';
export { DNS_TXT, systemDnsTxt, type DnsTxt } from './dns.js';
