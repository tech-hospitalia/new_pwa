# ADR-0008: Bounded-domain modules in the API and a shared web shell

- Status: accepted (2026-11-30) · Owner: principal architect
- Context: Phase 2 grew the API into three large controller files and copied the same 12 files into each of the three
  web apps. CLAUDE.md §3 asks for a modular monolith with isolated bounded domains.
- Decision (API):
  - One folder and one Nest module per domain under `apps/api/src/domains/`: platform, tenants, identity, patients,
    consent, catalog, scheduling, notifications, provider, admin, telemedicine, payments, audit.
  - Each domain's `index.ts` is its public API. ESLint (`no-restricted-imports`) rejects imports into another domain's
    internals; infrastructure (`http/`, `db/`, `config/`, `shared/`) may be imported by any domain.
  - A global core module (in `create-app.ts`) provides `ENV`, `Database` and `OidcService` once.
  - Routes and behaviour are unchanged; the OpenAPI drift test and a wiring test (`boot-check.test.ts`) guard this.
- Decision (web):
  - `@hl/web-bff/shell` provides the tenant root layout, not-found page and one `AppShell` (header, language switch,
    sign-in/out, navigation, footer) configured per surface. Apps keep only their pages and surface-specific components.
  - Shared Next config, CSP proxy, language route, theme CSS (`@hl/ui`), `tsconfig.next.json`; display formatters in `@hl/i18n`.
- Consequences: a new domain = new folder + `index.ts` + entry in `domains/index.ts`. Splitting a domain into a separate
  service later only requires replacing its `index.ts` exports with a client, because callers already go through it.
- Reversal trigger: a domain needing independent scaling or deployment (then extract it behind its index API).

## Amendment 2026-12-02 (ADR-0018 §4, W-11) — current shape
- **Domains (15):** platform, tenants, identity, patients, consent, catalog, scheduling, notifications, provider, admin, telemedicine,
  payments, audit, **encounters** (ADR-0011), **release** (D-24/D-42).
- **Table ownership (ADR-0018 §3):** each table is written by exactly one domain; others go through its exported functions
  (`scheduling.recordBookingTransition`, `patients.acknowledgePrivacyRequest` / `closePrivacyRequest`). Enforced by
  `apps/api/src/table-ownership.test.ts`. Catalogue and tenant-configuration tables are written by `admin` today; moving the catalogue
  writes into `catalog` is a later step.
- **Web shell:** the language switch is a client component (`lang-switch.tsx`) so it can return to the current page (ADR-0020 §3).
- **Still proposed, not done:** move domain UI that lives in `@hl/web-bff` (`PatientSearch`, the admin frame) into `@hl/ui` or a web-UI
  package, so the BFF package holds only server/proxy/client plumbing.
