/**
 * D-51 amendment (advisor 2026-12-02): the BFF stays thin — no domain logic, no direct database access. The web apps and @hl/web-bff
 * reach data only through the API (`/api/v1`). Allowed shared packages are pure: contracts, i18n, UI, tenant-config, patient-flow and
 * @hl/domain's shared tables (roles/permissions for navigation, session limits for the warning) — never the API's code, a database
 * driver, a database URL or SQL.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = new URL('../../../', import.meta.url).pathname;
const ROOTS = ['packages/web-bff/src', 'apps/patient-web/src', 'apps/provider-web/src', 'apps/admin-web/src'];
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [join(d, f)] : []));

const BANNED: [string, RegExp][] = [
  ['imports the API code', /from\s+['"](@hl\/api|[./]*apps\/api)[^'"]*['"]/],
  ['imports a database driver or ORM', /from\s+['"](pg|postgres|pg-pool|kysely|drizzle-orm|@prisma\/client|typeorm|sequelize)(\/[^'"]*)?['"]/],
  ['reads a database URL', /process\.env\.[A-Z_]*DATABASE_URL/],
  ['contains SQL', /['"`]\s*(SELECT\s+[\w*]|INSERT\s+INTO\s|UPDATE\s+app\.|DELETE\s+FROM\s)/i],
];

describe('thin BFF (D-51)', () => {
  it('web apps and the BFF never touch the database or the API internals', () => {
    const bad = ROOTS.flatMap((r) => files(join(REPO, r))).flatMap((f) => {
      const s = readFileSync(f, 'utf8');
      return BANNED.filter(([, re]) => re.test(s)).map(([why]) => `${f.slice(REPO.length)}: ${why}`);
    });
    expect(bad).toEqual([]);
  });

  it.each(['packages/web-bff', 'apps/patient-web', 'apps/provider-web', 'apps/admin-web'])('%s declares no database or API dependency', (pkg) => {
    const deps = Object.keys({ ...JSON.parse(readFileSync(join(REPO, pkg, 'package.json'), 'utf8')).dependencies });
    expect(deps.filter((d) => /^(pg|postgres|kysely|drizzle-orm|@prisma\/client|typeorm|sequelize|@hl\/api)$/.test(d))).toEqual([]);
  });

  it('the scan itself detects a violation (self-check)', () => {
    expect(BANNED.some(([, re]) => re.test("import { Pool } from 'pg';"))).toBe(true);
    expect(BANNED.some(([, re]) => re.test('await db.query(`SELECT id FROM app.bookings`)'))).toBe(true);
  });
});
