# Integration register

What each external dependency is in this repository today, how it is tested, and what proof exists. "Contract check" = our
side validated against our own schema/behaviour; "sandbox proof" = a real call to an authorized vendor sandbox (none exist yet).

| Integration | Installed version / form | Runtime state | Test form | Sandbox proof | Status |
|---|---|---|---|---|---|
| PostgreSQL | 16.15 (local), CI service | real | real DB integration tests (FORCE RLS, roles) | n/a | PASS |
| OIDC identity provider | `oidc-provider` 9.15.1 dev IdP (`infra/dev-idp`), `openid-client` 6.9.1 in API | local dev IdP only (synthetic users, no MFA) | real protocol E2E against the local IdP | none for a production IdP (ADR-0014 pending) | PASS locally; production IdP/MFA: BLOCKED (R-11) |
| Stream Video | no `@stream-io/*` package installed | `telemedicine` forced off; endpoints answer 503 `FEATURE_DISABLED` | fail-closed checks (`api-isolation.test.ts`, `qa-contracts.test.ts`) | none (no authorized sandbox; docs unreachable from this environment) | **BLOCKED** |
| Payments gateway | none | `payments` forced off; `/api/v1/payments/*` 503 (AT11 fail closed) | fail-closed checks (`api-isolation.test.ts`) | none | BLOCKED |
| Email / SMS vendor | none | email/SMS recorded `suppressed` (`integration_disabled` / `preference_off`) | outbox + preference tests | none | BLOCKED |
| DNS (domain ownership) | Node `dns.promises.resolveTxt` (time-bounded) | real lookups at runtime | fake resolver injected in tests; E2E uses unresolvable `.test` names | no real DNS proof | PASS (contract); real DNS: NOT RUN |
| TLS for tenant domains | platform/manual | not automated | — | — | NOT RUN (runbook step) |
| Analytics / ad pixels / chat widgets | none (excluded by design) | — | CSP has no third-party origins | n/a | n/a |

Rules: no credentials were requested or used; no production systems; mocks/fakes are never counted as sandbox proof.
Documentation check: playwright.dev and getstream.io returned no connection from this environment (2026-11-30); Playwright
options were verified against the installed 1.63.0 type definitions instead (`serviceWorkers: 'allow'|'block'`, `defaultBrowserType`).
