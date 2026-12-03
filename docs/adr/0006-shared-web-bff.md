# ADR-0006: Shared web BFF package

- Status: accepted (2026-11-28)
- Context: patient, provider and admin web apps all need the same server-side API access (forward Host as
  X-Forwarded-Host, forward session cookie) and the same same-origin `/api/v1/*` proxy. Copying it three times risks
  divergent security behaviour.
- Decision: `packages/web-bff` with three entry points: `./server` (server-only helpers, imports `server-only`),
  `./proxy` (route-handler factory with header allowlists), `./client` (browser fetch helpers that attach CSRF and
  Idempotency-Key headers). It contains no privileged logic: tenant resolution and authorization remain in the API.
- Consequences: one place to review BFF header handling; the repository layout gains one package beyond CLAUDE.md §3's list.

## Amendment 2026-12-02 (ADR-0018 §4, W-11) — current entry points
The package has grown beyond the original three entry points. Current exports: `./server`, `./proxy`, `./client` (as decided), plus
`./shell`, `./admin-shell`, `./lang`, `./security`, `./proxy-edge`, `./next-config`, `./pwa`, `./pwa-routes`, `./pwa-client`,
`./patient-search`, `./health`, `./admin-nav`. Server-only modules (`server`, `proxy`, `internal-auth`) import `server-only`
(ADR-0018 §1, scan test). It still contains no privileged logic: tenant resolution and authorisation remain in the API. UI that is not
BFF plumbing (`patient-search`, the admin frame) is proposed to move to `@hl/ui` or a web-UI package (ADR-0008 amendment).
