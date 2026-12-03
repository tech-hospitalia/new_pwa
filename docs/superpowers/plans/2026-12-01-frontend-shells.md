# Frontend Shells (patient mobile + admin workspace) — Plan

**Base:** `feat/frontend-shells` from `7c9482e` (`feat/patient-flow-foundation`). Chosen over `8381652` so the frontend has no
dependency on the teleconsultation/credit slice (telemedicine stays off; no lobby, SDK or credit UI here).
**Goal:** first slice of the patient and admin frontends on existing routes and APIs, with no behaviour or rule changes.

## Phases
1. **This slice** — patient shell (mobile bottom tabs, current-page state) over the existing discover → detail → book →
   server-confirmed flow; separate admin workspace shell (256 px collapsible grouped sidebar, top bar with language/theme/sign-out,
   #F8F9FC canvas, 24 px semibold titles); booking queue (status filter + existing cursor pagination, semantic table, states);
   availability and catalog on table surfaces. Gaps documented, never faked.
2. Patient visual pass against reference sheets once assets are available locally (sign-in/onboarding, clinic selection,
   clinician detail, history, notifications, settings).
3. Admin: branch/clinic model (needs schema + authorization design), global search API, data tables with server sorting.
4. Cross-engine CI, devices, screen-reader audit.

## Acceptance checklist (this slice)
- [ ] Existing booking flow unchanged; all existing E2E pass.
- [ ] Patient: bottom tabs visible ≤ 767 px only; `aria-current="page"` on the active tab and header link; RTL order mirrors.
- [ ] Admin: sidebar 256 px; collapse button with `aria-expanded`/`aria-controls`; grouped `nav` landmarks; canvas `#F8F9FC`;
      title 24 px / 600; theme toggle works and persists per viewer only; RTL sidebar on the right.
- [ ] Booking queue: status filter via the existing API, labelled; caption; empty/error/denied states; pagination keeps filter.
- [ ] No horizontal overflow at 360 / 768 / 1280 px; axe WCAG 2.2 A/AA clean on new pages; visible keyboard focus.
- [ ] No new API, rule, price, payment or auth change; authenticated pages remain `no-store`; tenant B never sees tenant A rows.
- [ ] lint / typecheck / build / unit / integration / E2E run; per-engine counts reported; Firefox/WebKit kept separate.
