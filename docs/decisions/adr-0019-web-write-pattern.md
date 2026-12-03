# ADR-0019 — One write pattern for the web apps

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: D-01, ADR-0010, QA-09, QA-11, QA-15, QA-16, QA-18 ·
Findings: W-1, W-2, W-3, W-4, W-5, W-8, W-12

## Context
The same two defects keep coming back because each form hand-rolls "send → busy → refresh": controls are offered again while
`router.refresh()` is still loading the new version (QA-11, QA-16, QA-18 — stale saves), and server-rendered fields lose what was typed
before hydration (QA-09). The review found the two worst remaining cases in clinical flows, eleven more refresh sites without a guard, and
two nested live regions that the QA-15 scan missed.

## Decision
Applied in batch 1:
1. **Clinician note editor (W-1).** The post-save refresh runs as a transition; every action (save, sign, share, void, addenda) uses
   `pending = busy || refreshing`, so no action can send the old version; the note area has `useEarlyInput`, so a note typed before the page
   loads is kept. Before, a second "Save draft" sent no version and got a false "changed in another window".
2. **Release acceptance (W-2).** The confirmation applies to the release and statement on screen: the component is keyed by
   `releaseId:statementVersion`, any refusal clears the tick, and the refresh after a refusal is a transition during which nothing can be
   accepted. Before, a refresh that brought a new release kept the tick and the enabled button.
3. **Nested live regions (W-5, QA-15 reopened and closed).** The scan now flags any live region (`role="…"`, `role={…}` or `aria-live`)
   wrapping an `Alert` whose tone is or can be `error`; the two remaining cases (admin action messages, notification preferences) now keep
   success in an always-present status region and show errors as their own `Alert`, the pattern working hours already used.

Applied in batch 2:
4. **A shared `useServerAction()` hook in `@hl/web-bff/client` (W-3, W-12).** `run(send, refreshWhen?)` sends one write; when the new
   server state should be shown, the page refresh starts as a transition **in the same tick that clears `busy`**, so `pending` never drops
   between the response and the refreshed version; `errorMessage(t, code)` is the shared code→message mapping. Migrated: domain claim;
   domain check/revoke; branch create; branch status; configuration "start a draft", publish and rollback; clinician profile, credential
   and login link (one shared submit); privacy-request acknowledge/close; patient erasure request; mark-as-read — eleven write sites in
   seven files. Release acceptance's success path now also refreshes in its transition (its form is replaced by the accepted note, so this
   is consistency, not a live race). `packages/web-bff/src/refresh-usage.test.ts` fails on any `router.refresh()` outside a transition.
   Form behaviour is otherwise unchanged: same messages, focus, and which outcomes refresh (a domain check that finds no record yet still
   does not). **Not included:** disabling writes while offline (W-8) — a behaviour change, proposed separately.

Applied in batch 3 (2026-12-02):
- **W-15. Full-page reloads after a write — applied.** The clinician's check-in/no-show (`provider-web/schedule-actions.tsx`) and the admin
  service status, create service, credential decision and role grant (`admin-actions.tsx`) had **no busy state at all**: a second press
  during the write resent the old version. They now run through `useServerAction()` — unavailable while the write is in flight, refreshed in
  place (no full reload); create service still clears its form on success, as the reload did. `cancel-appointment.tsx` was checked and
  **not changed**: its confirm button already stays disabled until the reload lands (no failing test could be written for it); moving it to
  the shared hook is cosmetic and left for when that component is next touched.
- **W-16. Refresh state is per component** — still recorded rather than changed (low impact; 409 protects it).
- **W-17. "Just taken" also covers "too late to book"** — still proposed (API contract and copy change).

5. **Confirm irreversible or authority-granting actions (W-4) — applied in batch 3.** A shared `ConfirmPanel` in `@hl/ui` (labelled group,
   confirm button focused when it appears, both buttons unavailable while the action is in flight). "Mark as missed" (terminal) asks
   "This cannot be undone" with "Keep appointment"; credential verify/reject name the credential type, reference and validity date (a verified
   medical licence allows release acceptance, D-40). Nothing is sent until confirmed.
6. **Live regions present before their text (W-5) — applied in batch 3.** A shared always-present `LiveStatus` in `@hl/ui`; the eight
   client sites that mounted a `role="status"` element together with its text (domain claim TXT record and domain/branch messages, booking
   hold notice and "holding", clinical note "saved", consent "saved", admin action success) now change the text of a region already in
   the page. `packages/web-bff/src/live-status-usage.test.ts` fails on the old pattern in any client component (server-rendered pages are
   read with the page and are not affected).

Applied 2026-12-02 (group 1):
7. **ADR-0010 wording (W-8) — applied.** §4 described a re-check of `/api/v1/me` on back/forward restore; the code reloads the page, which
   is equivalent. ADR-0010 §4 now describes the reload.

## Alternatives considered
- `key={version}` on every versioned widget: remounts discard in-progress typing; the transition guard keeps it.
- Server actions instead of the BFF proxy: a larger change to the BFF contract (ADR-0006); not needed to fix the defect class.

## Evidence
`tests/e2e/batch3-writes.spec.ts` (W-15: check-in, create service, service status, role grant, credential decision — each holds the
server's answer and checks the control cannot be used again; W-4: no-show and credential confirmations, nothing sent until confirmed —
all seen failing first), `packages/web-bff/src/live-status-usage.test.ts` (W-5, seen failing on six files / eight sites).
`tests/e2e/write-refresh.spec.ts` (W-3: one test per write site, thirteen tests; each holds the post-write refresh and was seen failing
with the control still enabled before the hook), `packages/web-bff/src/refresh-usage.test.ts` (W-12 scan, seen failing on the twelve
bare calls), `tests/e2e/encounters.spec.ts` (W-1, held refresh), `tests/e2e/early-input.spec.ts` (W-1 note typed before hydration — seen failing with the
fix removed), `tests/e2e/release-acceptance.spec.ts` (W-2), `packages/web-bff/src/alert-usage.test.ts` (W-5).
