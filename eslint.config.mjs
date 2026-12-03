import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/next-env.d.ts', 'playwright-report/**', 'test-results/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly', fetch: 'readonly', window: 'readonly', document: 'readonly', localStorage: 'readonly', sessionStorage: 'readonly', requestAnimationFrame: 'readonly', Response: 'readonly', Headers: 'readonly', FormData: 'readonly', URLSearchParams: 'readonly', Buffer: 'readonly' } },
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='query'] > TemplateLiteral[expressions.length>0]", message: 'Use parameterized queries ($1) — never interpolate into SQL.' },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Client bundles must never import server-only code.
    files: ['apps/*-web/**/*.{ts,tsx}', 'packages/ui/**/*.{ts,tsx}', 'packages/contracts/**/*.ts', 'packages/i18n/**/*.ts', 'packages/tenant-config/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@hl/api', '**/apps/api/**', 'pg', '@nestjs/*', 'openid-client'], message: 'Server-only module in client-reachable code.' }] }],
    },
  },
  {
    // Native integration boundary: the shared patient presentation contract stays renderer- and platform-neutral.
    files: ['packages/patient-flow/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react-native', 'next', 'next/*', '@hl/web-bff', '@hl/web-bff/*', '@hl/ui', '@hl/api', '**/apps/**', 'pg', '@nestjs/*', 'openid-client'],
              message: 'Platform-neutral package: no renderer, browser/session (web-bff) or server imports.',
            },
          ],
        },
      ],
    },
  },
  {
    // Modular monolith boundary: a domain imports another domain only through its public index.ts.
    files: ['apps/api/src/domains/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Duo MR!2: another domain only via its index.js — whether written as ../x/… or ../../domains/x/…; above the
              // domains folder only the shared infrastructure (http, db, config, shared) may be imported.
              regex: '^\\.\\./(?:[^./][^/]*|\\.\\./domains/[^/]+)/(?!index\\.js$).+|^\\.\\./\\.\\./(?!(?:http|db|config|shared|domains)/)',
              message: 'Import other domains via their index.js (public API) only; outside domains/, only http, db, config and shared.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
