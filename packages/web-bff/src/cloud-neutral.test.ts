/**
 * D-68 (founder, 2026-12-02 22:14 Cairo): the build stays portable to Huawei Cloud (Riyadh). Application code — the API, the BFF and the web
 * apps — must not depend on AWS-only services directly: no AWS (or other cloud vendor) SDK, no instance-metadata endpoint, no AWS-specific
 * environment variables. Cloud services are reached through standard protocols behind adapters (PostgreSQL, a Valkey-compatible endpoint,
 * an S3-compatible object store, OIDC), configured from plain environment variables.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = new URL('../../../', import.meta.url).pathname;
const ROOTS = ['apps/api/src', 'apps/patient-web/src', 'apps/provider-web/src', 'apps/admin-web/src', 'packages'];
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    if (['node_modules', 'dist', '.next'].includes(f)) return [];
    const p = join(d, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });

const BANNED: [string, RegExp][] = [
  ['imports a cloud vendor SDK', /from\s+['"](@aws-sdk\/[^'"]+|aws-sdk|@huaweicloud\/[^'"]+|@google-cloud\/[^'"]+|@azure\/[^'"]+)['"]/],
  ['calls an instance-metadata endpoint', /169\.254\.169\.254|metadata\.google\.internal/],
  ['reads AWS-specific environment variables', /process\.env\.(AWS_[A-Z_]+|ECS_CONTAINER_METADATA_URI[A-Z_0-9]*)/],
];

describe('D-68 cloud-neutral application code', () => {
  it('no application module depends on a cloud vendor directly', () => {
    const bad = ROOTS.flatMap((r) => files(join(REPO, r))).flatMap((f) => {
      const s = readFileSync(f, 'utf8');
      return BANNED.filter(([, re]) => re.test(s)).map(([why]) => `${f.slice(REPO.length)}: ${why}`);
    });
    expect(bad).toEqual([]);
  });

  it.each(['apps/api', 'apps/patient-web', 'apps/provider-web', 'apps/admin-web', 'packages/web-bff'])('%s declares no cloud vendor SDK', (pkg) => {
    const deps = Object.keys(JSON.parse(readFileSync(join(REPO, pkg, 'package.json'), 'utf8')).dependencies ?? {});
    expect(deps.filter((d) => /^(@aws-sdk\/|aws-sdk$|@huaweicloud\/|@google-cloud\/|@azure\/)/.test(d))).toEqual([]);
  });

  it('the scan itself detects a violation (self-check)', () => {
    expect(BANNED.some(([, re]) => re.test("import { S3Client } from '@aws-sdk/client-s3';"))).toBe(true);
    expect(BANNED.some(([, re]) => re.test("await fetch('http://169.254.169.254/latest/meta-data/')"))).toBe(true);
  });
});
