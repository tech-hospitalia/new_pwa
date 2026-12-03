# @hl/patient-flow — native integration boundary

Platform-neutral presentation contract for the patient flow **discover → service detail → booking review →
server-confirmed result**. Today it has one renderer: the React web/PWA app (`apps/patient-web`). **No React Native app
exists** in `new_pwa` or in the legacy `hospitalia/website` (React 17 web, CRA); nothing native has been built or run.

## What is in the contract (native-ready, unit-tested)
| Export | Purpose | Web adapter (implemented) |
|---|---|---|
| `bookingReducer`, `initialBookingState`, `BookingState`, `BookingAction`, `isBusy`, `canAct` | Booking state machine: hold → review → confirm/release, reconciliation (`checking`/`uncertain`), connectivity. `confirmed` only from a server appointment with status `confirmed`. | `apps/patient-web/src/components/booking-flow.tsx` (`useReducer`) |
| `errorKey`, `statusKey` | Server code / booking status → message key (unknown → generic) | booking flow, `appointments/page.tsx`, `appointments/[id]/page.tsx` |
| `slotView` | Tenant-local day grouping, clinician filter; `null` = load failed (error), `[]` = empty | booking flow; `book/[serviceId]/page.tsx` passes `null` on failure |
| `priceView` | Total incl. tax + optional tax line | `services/page.tsx`, `services/[id]/page.tsx`, booking review, `appointments/[id]/page.tsx` |
| `brandTokens`, `BRAND_TOKEN_CSS_VARS` (in `@hl/tenant-config`) | Renderer-neutral tenant colors + font key; no new values | `brandingCssVariables()` is built on them |

Copy and formatting come from `@hl/i18n` (ICU messages, `Intl`).

## Enforced boundary
- `tsconfig.json` has `lib: ["ES2023"]` (no DOM): browser globals fail the typecheck.
- ESLint (`eslint.config.mjs`) forbids `react`, `react-dom`, `react-native`, `next`, `@hl/web-bff`, `@hl/ui` and server modules here.
- Never move transport, cookies/CSRF, session, service-worker or storage code into this package.

## For a future native adapter (not implemented)
Follow React Native's platform-specific code guidance (https://reactnative.dev/docs/platform-specific-code; the page was
unreachable from this build environment on 2026-12-01, so re-check it before starting): keep shared logic in plain `.ts`
files like these; put platform differences in the native app as platform-extension files (`.native.tsx`, or
`.ios.tsx`/`.android.tsx`) or `Platform.select`, never inside this package.

A native renderer must supply its own, separately reviewed:
1. **Transport and identity**: the web uses an HttpOnly session cookie + CSRF through the BFF (`@hl/web-bff/client`), which
   does not transfer to native. A native auth/token design needs a security review (staff/patient session, revocation).
2. **Connectivity**: dispatch `{ type: 'connectivity', online }` from the platform's network API.
3. **Reconciliation**: same rule as web — one Idempotency-Key per intent, retry on transport failure, then read back.
4. **Rendering and accessibility**: map message keys, `brandTokens` (font key → platform font) and focus/announcements
   (web uses focus on the review heading and `role="status"` regions).
5. **Storage**: no authenticated data persisted on device unless an approved offline design exists.
6. **Verify on Hermes**: `Intl.DateTimeFormat` with `timeZone` and Arabic locales, used by `@hl/i18n`.
