/**
 * E-13 (ADR-0014 §10): web apps behind the ALB. `next start` keeps idle connections for 5 s by default; the ALB keeps them for 60 s,
 * so it would reuse sockets Next has closed (intermittent 502). Each app's start script must keep them longer, and each app serves a
 * tenant-less /healthz route for the target-group health check.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const APPS = ['patient-web', 'provider-web', 'admin-web'];
const root = new URL('../../../apps/', import.meta.url).pathname;

describe('web apps behind the load balancer', () => {
  it.each(APPS)('%s keeps idle connections longer than the ALB idle timeout', (app) => {
    const start: string = JSON.parse(readFileSync(`${root}${app}/package.json`, 'utf8')).scripts.start;
    const ms = Number(/--keepAliveTimeout (\d+)/.exec(start)?.[1] ?? 0);
    expect(ms).toBeGreaterThan(60_000);
  });

  it.each(APPS)('%s serves /healthz', (app) => {
    expect(existsSync(`${root}${app}/src/app/healthz/route.ts`)).toBe(true);
  });
});
