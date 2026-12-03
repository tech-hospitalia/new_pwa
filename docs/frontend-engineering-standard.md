# Front-end engineering standard (advisor-confirmed 2026-12-02)

Status: **advisor-confirmed** (decision log D-59), alongside the UI design standard (`docs/ui-design-standard.md`, D-58). The front-end
engineer reviews every frontend slice against the 35-item checklist (FE-1…FE-35, kept by the advisor). This page records the binding rules.

## Platform
- Next.js App Router. PWA via **Serwist** (`@serwist/next`) with a hand-written `app/sw.ts`; `next-pwa` is unmaintained and not used.
- Typed `app/manifest.ts`. BFF only; **no secrets in the client bundle**.

## Forms (non-negotiable)
- Read values at submit **from the live DOM** (`FormData`), never a hydrated copy.
- Shared early-input hook and a **per-form early-input test**.
- Double submit impossible via `useServerAction`; `ConfirmPanel` for irreversible or authority-granting actions; always-present `LiveStatus`.
- Field-level, bilingual 422 errors with focus management.

## Save and refresh
- One shared pattern (`useServerAction`). Optimistic UI is opt-in only and **never for patient data**. Idempotency keys on retries.

## PWA and caching
- Cache the shell, **never patient data**; authenticated API requests are NetworkOnly.
- **No PHI in localStorage, sessionStorage or Cache Storage**; session tokens only in httpOnly cookies.
- IndexedDB only for an **encrypted offline outbox, wiped on sign-out** (not built; writes are online-only today).

## iOS
- **Correction (supersedes any earlier assumption):** Safari's 7-day script-writable storage eviction does **not** apply to web apps
  installed to the Home Screen. The install prompt, and the design in which the server is the source of truth, matter even more.
- No Background Sync. A custom "Share → Add to Home Screen" hint. `dvh`/`svh` units, safe-area insets, inputs ≥ 16 px.

## RTL
- Logical properties only; `lang` and `dir` per locale; phone numbers and codes isolated LTR; Hijri + Gregorian dates; every screen
  reviewed in both directions.

## Accessibility
- WCAG 2.2 AA; **Lighthouse Accessibility 100 in CI**; VoiceOver (iOS), TalkBack and NVDA passes and a keyboard-only pass are release
  blockers.

## Performance budgets
- LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, TBT ≤ 200 ms; Lighthouse Performance ≥ 90, Accessibility 100.
- JavaScript ≤ 170 KB gzip initial / 300 KB total; images WebP/AVIF.

## Testing bar
- Unit, integration and E2E on Chromium, Firefox and WebKit, with **zero retries, skips or flaky tests**; per-form tests; RTL and LTR
  visual pass; real-device pass before release; release gating verified.

## Tests that involve time (advisor, 2026-12-02)
- **Armed-marker pattern:** a client component whose behaviour depends on timers marks the document once its timers are running
  (e.g. `<html data-session-watch="armed">`, `SessionTimeoutNotice`); a test that moves Playwright's fake clock **waits for that mark first**.
  Moving the clock before hydration was the cause of the D-50 CI failure (pipeline 3144790344).
- **No time-of-day-dependent tests:** a test must not pass, fail or skip depending on the wall-clock time. The `batch3-writes` no-show test's
  00:00–00:20 Cairo skip is a known gap, fixed in the D-59 gap slice.

## Gaps against the current code (to plan as slices; none is a claim of compliance)
| Rule | Today | Needed |
|---|---|---|
| Serwist + `app/sw.ts` | Hand-written static-only worker served by `/sw.js` (`@hl/web-bff/pwa-routes`, D-47 gating) | Migrate to Serwist keeping the D-47 release gate and the never-cache-private rules |
| Typed `app/manifest.ts` | Manifest served by a route (`/manifest.webmanifest`) | Move to `app/manifest.ts` |
| Lighthouse 100/90 in CI, JS budgets | Not measured in CI (axe checks in E2E) | Add a Lighthouse CI job and bundle-size budget check |
| Field-level bilingual 422 errors | Form-level errors in most forms | Per-field mapping with focus |
| iOS install hint, `dvh`/safe-area | Not present | Add with the UI slice |
| Encrypted offline outbox | Not built (online-only writes) | Only if offline writes are approved |
| Zero skips | `batch3-writes` no-show test skips 00:00–00:20 Cairo by design | Replace the time-of-day skip with a fixed clock |
| localStorage | Admin sidebar open/closed only (no PHI) | Compliant; keep it PHI-free |
