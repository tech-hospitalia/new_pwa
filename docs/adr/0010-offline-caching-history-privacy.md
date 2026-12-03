# ADR-0010 — Offline, caching and history-privacy contract

Status: **accepted** (Mohamed, 2026-11-30) · Related: CLAUDE.md §6, plan gates 3b-3…3b-6, 3b-10, 3b-11

## Decision
1. **Static-only service worker.** It caches only versioned build assets (`/_next/static/*`), the icon and a generic `/offline` page.
   It never caches `/api/*` or any HTML other than `/offline`. It has no offline write queue and no background sync.
2. **Online-only writes.** When offline, write controls are disabled and nothing is queued.
3. **Private responses** send `Cache-Control: no-store`. On sign-out the server session is revoked first, then caches and storage are
   cleared, then the page navigates with `location.replace`.
4. **Back/forward privacy.** When a page enters the back/forward cache (`pagehide` with `persisted`) its content is hidden, so the stored
   snapshot shows nothing private. When it is restored (`pageshow` with `persisted`) it stays hidden and the page **reloads**: the server
   renders it again with a fresh session check (signed out, expired or revoked → no private content). Offline, the reload gets the generic
   offline page from the service worker. (Wording corrected 2026-12-02, ADR-0019 §7 / W-8: an earlier text described a client-side
   `GET /api/v1/me` re-check; the reload is equivalent and is what `HistoryPrivacyGuard` does.)
5. **Lost-response reconciliation.** Each booking write intent uses one in-memory `Idempotency-Key`. A timeout shows
   "Checking your booking…", then a replay or re-fetch shows the true server state. The UI never shows a false success or failure.
6. **Evidence.** Playwright covers headers, cache contents and the handler. Real BFCache restoration must be checked on real Android
   Chrome, iPhone Safari and the installed iPhone Home Screen app. Automated runs are not release evidence for gate 3b-10.

## Consequences
No offline reading of appointments or notes. That is intended: no private data is stored on devices (CLAUDE.md §6).
