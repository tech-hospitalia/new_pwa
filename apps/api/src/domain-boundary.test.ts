/**
 * ADR-0008 / Duo MR!2: a domain may import another domain only through its public index.js. The lint rule must reject deep
 * imports into another domain's internals, while still allowing the shared infrastructure folders.
 */
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: new URL('../../../', import.meta.url).pathname });
const FILE = 'apps/api/src/domains/scheduling/boundary-probe.ts';
const flagged = async (spec: string) => {
  const [r] = await eslint.lintText(`import { x } from '${spec}';\nexport const y = x;\n`, { filePath: FILE });
  return r!.messages.some((m) => m.ruleId === 'no-restricted-imports');
};

describe('domain boundary lint rule', () => {
  it('rejects imports into another domain internals, however the path is written', async () => {
    expect(await flagged('../catalog/catalog.controller.js')).toBe(true);
    expect(await flagged('../../domains/catalog/catalog.controller.js')).toBe(true);
    expect(await flagged('../../domains/catalog/internal/rules.js')).toBe(true);
  });

  it('allows other domains public index and the shared infrastructure folders', async () => {
    for (const ok of ['../catalog/index.js', '../../http/errors.js', '../../db/database.js', '../../config/env.js', '../../shared/validation.js']) {
      expect(await flagged(ok), ok).toBe(false);
    }
  });
});
