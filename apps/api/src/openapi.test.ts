import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { adminRoleRequestSchema } from '@hl/contracts';
import { describe, expect, it } from 'vitest';
import { ALL_CONTROLLERS } from './domains/index.js';
import { buildOpenApi, ROUTES } from './openapi.js';

const METHODS = ['get', 'post', 'put', 'delete', 'patch', 'all', 'options', 'head'];

/** Reads Nest route metadata so the spec cannot silently drift from the controllers. */
function registeredRoutes(): string[] {
  const controllers = ALL_CONTROLLERS.filter((c) => Reflect.getMetadata(PATH_METADATA, c) !== undefined);
  const out: string[] = [];
  for (const c of controllers as (new (...a: never[]) => unknown)[]) {
    const base = String(Reflect.getMetadata(PATH_METADATA, c));
    for (const name of Object.getOwnPropertyNames(c.prototype).filter((n) => n !== 'constructor')) {
      const fn = (c.prototype as Record<string, unknown>)[name];
      if (typeof fn !== 'function' || Reflect.getMetadata(PATH_METADATA, fn) === undefined) continue;
      const paths = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, fn));
      const method = METHODS[Reflect.getMetadata(METHOD_METADATA, fn) as number] ?? 'unknown';
      for (const p of paths) {
        const full = `/${[base, p].filter((x) => x && x !== '/').join('/')}`.replace(/:(\w+)/g, '{$1}');
        out.push(`${method} ${full}`);
      }
    }
  }
  return out;
}

describe('OpenAPI contract', () => {
  it('documents every registered route', () => {
    const documented = new Set(Object.entries(ROUTES).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p}`)));
    const missing = registeredRoutes().filter((r) => {
      const [method, path] = r.split(' ') as [string, string];
      if (method === 'all') {
        // Fail-closed catch-alls (telemedicine, payments) are documented as templated paths.
        return ![...documented].some((d) => d.includes('/telemedicine/{action}') || d.includes('/payments/{path}'));
      }
      return !documented.has(`${method} ${path}`);
    });
    expect(missing).toEqual([]);
  });

  it('Duo MR!1: the role-grant summary names exactly the roles the API accepts', () => {
    const summary = ROUTES['/api/v1/admin/members/{userId}/roles']!.post!.summary;
    const ALL_ROLES = ['patient', 'provider', 'scheduler', 'billing', 'tenant_admin', 'clinical_supervisor', 'platform_admin', 'auditor'];
    const grantable = adminRoleRequestSchema.shape.role.options as readonly string[];
    expect(ALL_ROLES.filter((r) => new RegExp(`\\b${r}\\b`).test(summary))).toEqual(ALL_ROLES.filter((r) => grantable.includes(r)));
  });

  it('committed docs/openapi.json is up to date', () => {
    const committed = JSON.parse(readFileSync(new URL('../../../docs/openapi.json', import.meta.url), 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(buildOpenApi())));
  });
});
