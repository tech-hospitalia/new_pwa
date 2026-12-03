# ADR-0001: Stack and repository layout

- Status: accepted (2026-11-28) · Owner: principal architect
- Context: CLAUDE.md §3 proposes TypeScript/pnpm/Next.js/NestJS/PostgreSQL/Playwright. Versions verified only via npm registry (vendor-verification.md).
- Decision: pnpm workspace monorepo; TypeScript 6.0.3 strict; Node 22 LTS (installed); Next.js 16.4.6 App Router for the three web apps;
  NestJS 12.6.3 modular monolith (`apps/api`); PostgreSQL 16 with hand-written SQL migrations; Vitest 5 for unit/integration; Playwright 1.63 for E2E;
  Tailwind CSS 4 with CSS logical properties.
- Alternatives: TypeScript 7.0 (rejected: outside typescript-eslint peer range); an ORM such as Prisma/Drizzle (rejected for Phase 1: RLS policies,
  composite FKs and role grants are clearer as reviewed SQL; may revisit for query typing).
- Consequences: three Next apps share `packages/ui`, `packages/i18n`, `packages/contracts`; server-only code lives only in `apps/api`.
  Shared packages are compiled by TypeScript project references-free `tsc --noEmit` checks and consumed as source (`transpilePackages`).
- Reversal trigger: incompatibility found when official docs are re-read (V-01).
