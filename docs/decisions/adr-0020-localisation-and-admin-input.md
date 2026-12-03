# ADR-0020 — Localisation correctness and admin input

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0004, CLAUDE.md §5–§7 · Findings: W-6, W-7, W-13

## Context
Arabic and English are first-class, but some admin text still shows raw codes, one generic message names the wrong record type, and the
service form makes Saudi pricing impossible.

## Decision
Applied in batch 1:
1. **Neutral stale-version message (W-6).** `error.STALE_VERSION` no longer says "this appointment" (EN) / "هذا الموعد" (AR); it is shown for
   branches, services, settings and appointments alike. Record-specific messages stay where they exist (`profile.*`, `encounter.*`).

Applied 2026-12-02 (group 1):
2. **No raw codes for admins (W-6) — applied.** Roles, fonts, credential statuses and contrast pairs have Arabic/English labels; a
   failed admin save shows the translated error (no "(STALE_VERSION)"). `packages/web-bff/src/admin-labels.test.ts` (seen failing first)
   checks the labels and scans admin pages for raw codes. Original proposal: Translate roles, credential statuses, font names and contrast pairs; replace "(STALE_VERSION)" style
   messages with the mapped text.
3. **Language switch keeps the page (W-13) — applied.** A client `LangSwitch` passes the current path as `next` in both shells
   (`tests/e2e/lang-switch.spec.ts`, seen failing first); `create-profile-form` now reads the catalogue
   (`packages/web-bff/src/catalogue-usage.test.ts`). Original proposal: `/lang?to=` in both shells passes `next`, so switching language does not drop booking context;
   `lang` on the "English"/"العربية" options; move `create-profile-form`'s private copy into the catalogue (it skips the completeness check).

Held for Mohamed (product decision):
4. **Service pricing in the admin (W-7).** Enter amounts in major units for the tenant currency (converted to minor units on submit) and add
   tax rate and preparation fields — today a Saudi admin cannot create a taxed service and a factor-of-100 error is easy. Exposing modality
   is a product decision.

## Evidence
`packages/i18n/src/index.test.ts` (W-6).
