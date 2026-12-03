# ADR-0012: Platform-neutral patient flow presentation contract

- Status: accepted for implementation by product owner (2026-12-01); visuals deferred until mobile designs arrive.
- Context: the owner wants React/React Native reuse for the patient booking flow without replacing the web stack. Verified
  2026-12-01: no React Native code in `new_pwa` or the legacy `hospitalia/website` (React 17 web). Booking state, price
  formatting and status keys were embedded in web components and repeated across four pages.
- Decision: new workspace package `@hl/patient-flow` holding only renderer-neutral TypeScript (state machine, selectors,
  message-key mapping); `@hl/tenant-config` exposes `brandTokens()`. The web app is the only adapter. No React Native,
  React Native Web or Expo is added; no native app is scaffolded.
- Boundary: no DOM lib in the package tsconfig; ESLint forbids renderer, web-bff and server imports (`packages/patient-flow/README.md`).
- Consequences: a future native app can reuse flow rules and copy, but must design its own transport/identity, storage and
  accessibility mapping (security review required). Final layout and branding wait for the Figma/mobile screenshots.
- Reversal trigger: if a native app is not pursued, the package still removes duplication and can stay as is.
