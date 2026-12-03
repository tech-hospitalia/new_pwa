# Patient Flow Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract a platform-neutral presentation contract for the patient discover → detail → book review → server-confirmed flow, wire it into the existing web renderer, and close the missing error/pending/offline states — without visual decisions.

**Architecture:** New workspace package `@hl/patient-flow` (pure TypeScript, `lib` without DOM, no React/Next/web-bff imports, enforced by tsconfig + ESLint). It holds the booking state machine (actions/state/reducer), error/status message-key selectors, slot and price view selectors. `@hl/tenant-config` gains a renderer-neutral `brandTokens()` that `brandingCssVariables()` is rebuilt on (same output). `apps/patient-web` stays the only renderer (web adapter). A React Native adapter is *not* built: no native app exists in either repository.

**Tech Stack:** TypeScript 6, React 19 / Next.js 16 (existing), Vitest, Playwright 1.63. No new external dependency.

**Spec:** owner request 2026-12-01 (session); `docs/traceability/` Track B plan delta (session output).

## Global Constraints
- Keep routes, BFF, APIs, tenant theming and booking invariants; no React Native Web, Expo or new runtime.
- No new style values; tokens contract only re-expresses `PublicBranding.colors` + `font`.
- Success is shown only after the server returns a confirmed appointment; uncertain transport → read back, never guess.
- No authenticated data in client persistence, URLs, telemetry or the service-worker cache.
- EN/LTR and AR/RTL copy for every new key; translations remain DRAFT (R-12).

## Review Focus
1. Availability request fails → patient sees an error with a retry, not "no free times" (Task 3 E2E is not possible: the fetch is server-side; pinned by `slotView(null)` unit test + page wiring).
2. Browser goes offline on the booking page → offline status announced, slot/confirm actions disabled, no false state (Task 3 E2E `offline`).
3. Slow confirm response → "Confirming…" status, no success text until the server responds (Task 3 E2E `confirming`).
4. Confirm returns an appointment that is not `confirmed` → no success (reducer unit test).
5. Unknown server error code → generic message, never a raw key (unit test).

---

### Task 1: `@hl/patient-flow` contract
**Files:** Create `packages/patient-flow/{package.json,tsconfig.json,tsconfig.build.json,README.md}`, `src/{index.ts,booking.ts,slots.ts,price.ts}` + `src/*.test.ts`; modify `eslint.config.mjs`, `pnpm-lock.yaml` (workspace link only).
**Produces:** `bookingReducer(state, action)`, `initialBookingState`, types `BookingState<A>`, `BookingAction<A>`; `errorKey(code?)`, `statusKey(status)`; `slotView(slots|null, {providerId, day}, fmt)` → `{status:'error'}|{status:'empty'}|{status:'ready', days, activeDay, daySlots}`; `priceView({priceMinor,taxMinor,currency}, locale, fmt)` → `{total, tax: string|null}`.
- [ ] RED: unit tests for each export; run `pnpm exec vitest run --project unit packages/patient-flow` → fail (module missing).
- [ ] GREEN: implement; tests pass.

### Task 2: Brand token contract
**Files:** `packages/tenant-config/src/index.ts`, `index.test.ts`.
**Produces:** `type BrandTokens`, `brandTokens(b)`, `BRAND_TOKEN_CSS_VARS`; `brandingCssVariables` built from them (unchanged output).
- [ ] RED: test `brandTokens` + equality of `brandingCssVariables` output with the previous literal mapping. GREEN.

### Task 3: Wire web adapter + missing states
**Files:** `apps/patient-web/src/components/booking-flow.tsx`, `app/(tenant)/book/[serviceId]/page.tsx`, `services/page.tsx`, `services/[id]/page.tsx`, `appointments/[id]/page.tsx`, `appointments/page.tsx`; `packages/i18n/src/messages.ts` (`book.confirming`, `book.slotsUnavailable`); `tests/e2e/patient-flow.spec.ts`.
- [ ] RED: E2E `offline` and `confirming` fail on Chromium.
- [ ] GREEN: booking flow uses reducer/selectors; online/offline listener (web adapter); `slots: null` on availability failure; pages use `priceView`/`statusKey`.
- [ ] Regression: lint, typecheck, build, unit, integration, e2e.
