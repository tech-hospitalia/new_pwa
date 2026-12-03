# 06 — API / SDK integration register (incl. GetStream audit)

Maintained register: `docs/qa/integration-register.md` (installed versions, runtime state, test form). This file adds the
legacy → target mapping and the mission's GetStream audit. "Sandbox proof" means a real call to an authorized vendor sandbox;
mocks and fail-closed checks never count as sandbox proof.

## Legacy integrations → target
| Legacy | Legacy evidence | Target | Status |
|---|---|---|---|
| Custom REST backend (`REACT_APP_API_BASE_URL`, envelope `statuscode/statusmessage/responseobject`) | `2794e85/src/axios.js:8` | Versioned `/api/v1` NestJS API, Zod contracts, OpenAPI (`docs/openapi.json`, drift test) | REPLACED |
| SMS OTP (via backend) | `auth.js:54-62`, `callRequest.js:29-50` | None; IdP handles authentication; SMS vendor not approved | BLOCKED |
| Google Maps `@react-google-maps/api` ^2.1.1 | `Map.js:3,46-48` | None (home services off) | BLOCKED (vendor + privacy review) |
| Facebook Messenger chat | `App.js:22,179-183` | Excluded | DEPRECATED_APPROVED |
| Firebase Analytics 8.7.1 (CDN) | `public/index.html:51-73` | Excluded (no analytics on patient routes) | DEPRECATED_APPROVED |
| Push (FCM placeholder) | `auth.js:9` | None; in-app inbox only | BLOCKED (approved channel needed) |
| Payment gateway | none | Payments module fails closed | BLOCKED |
| Video | none | Stream Video (mandatory per CLAUDE.md §8) | BLOCKED — see audit |

## GetStream audit (2026-12-01)
| Check (CLAUDE.md §8) | Finding | Evidence | Result |
|---|---|---|---|
| `@stream-io/video-react-sdk` / `@stream-io/node-sdk` installed and pinned | Not installed (no `@stream-io/*` in any `package.json` or lockfile) | `grep -i stream **/package.json` → none | NOT IMPLEMENTED |
| Official docs verified | getstream.io refused by egress proxy (403) on 2026-11-30 and 2026-12-01 | proxy log | BLOCKED |
| Sandbox credentials | None provided; not requested (owner instruction: do not use offered credentials) | — | BLOCKED |
| Port / contract | `packages/telemedicine/src/index.ts`: `TelemedicineProvider` (provision, token, admit, end), video state set, terminal states; `telemedicineAvailability()` always `available: false` | file | PRESENT (contract only) |
| No fake adapter | No mock adapter exists that could be mistaken for success | same file header | PASS |
| Endpoints fail closed | `/api/v1/appointments/{id}/telemedicine/*`: 401 anonymous, 503 `FEATURE_DISABLED` authenticated; tenant flag reports off | `tests/integration/api-isolation.test.ts:245-271` | PASS (fail closed) |
| Secret handling | `STREAM_API_SECRET` only in server env schema; not in client bundles | `.env.example`; build output | PASS (by inspection) |
| Webhook `POST /webhooks/stream/{integrationId}` | Not implemented | — | NOT IMPLEMENTED |
| AT04–AT10, AT14 | Cannot run without SDK + sandbox | — | BLOCKED |

**Conclusion:** telemedicine is safely disabled; nothing in the target claims a working video integration. Phase 3 video exit gate
(actual two-user sandbox call) is unmet. Needed from the owner: network access to getstream.io, an approved Stream sandbox app
(key/secret supplied through the environment secret store, never chat), DPA/subprocessor review and jurisdiction approval.

## Other runtime dependencies
| Dependency | Version | Proof |
|---|---|---|
| PostgreSQL | 16.15 local; 16 in CI | real integration tests (173) |
| OIDC | `oidc-provider` 9.15.1 (dev IdP), `openid-client` 6.9.1 | real protocol E2E against local IdP; production IdP BLOCKED |
| DNS TXT verification | `dns.promises.resolveTxt` | fake resolver in tests; real DNS NOT RUN |
| Playwright | 1.63.0 (Chromium local; Firefox/WebKit in CI image) | CI pipeline 3135503858: Firefox 28/28, WebKit 28/28 |
