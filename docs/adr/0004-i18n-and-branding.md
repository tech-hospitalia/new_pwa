# ADR-0004: Bilingual i18n and tenant branding tokens

- Status: accepted (2026-11-28)
- Decision:
  - `packages/i18n`: ICU messages via `intl-messageformat` 12.2.1; locales `ar` (rtl) and `en` (ltr); `Intl` for numbers, currency, dates with tenant timezone.
    Missing keys fail the unit test suite (parity check). Chosen over next-intl to keep one formatter usable by API, notifications and all apps.
  - `packages/tenant-config`: Zod schema for public branding (bilingual name, hex colors, enumerated font stack, logo asset key) and private config
    (feature flags, secret references only). No arbitrary CSS/HTML/JS. Publishing requires WCAG 2.2 contrast ≥ 4.5:1 for text tokens.
  - Branding is rendered as CSS custom properties on `<html>`; layout uses logical properties (`margin-inline`, `padding-inline`, `text-align: start`).
- Consequences: translations are drafts until reviewed by a clinical/language owner (R-12).
