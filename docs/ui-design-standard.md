# UI design standard (advisor-confirmed 2026-12-02)

Status: **advisor-confirmed** (decision log D-58). The full standard and its review checklist are kept by the advisor; the UI designer
reviews screens against that checklist when frontend slices land. This page records the binding rules for engineering.

## Colour
- Primary plum `#6D28D9`; accent teal `#0F766E`.
- Bright teal `#14B8A6` is **decoration only — never text**.
- Text-bearing surfaces use only the **dark gradient** (plum-800 → teal-800). A **light gradient behind text or icons is banned**.
- **Scope (advisor, D-58):** these are the **platform default** — for new tenants and the CareSync default surfaces. Each tenant keeps its
  own validated brand tokens; **Hospitalia keeps its tenant plum `#8A0F8E`** (owner decision 2026-12-01). The contrast and gradient rules
  apply to every tenant theme.

## Type and numerals
- UI font **IBM Plex Sans Arabic**; **Cairo** for display headings only.
- **Western digits everywhere**; appointment cards show **Hijri and Gregorian** dates.
  - *Clarification (advisor ruling, D-62):* Western digits where digits are used — the rule does not force digits into Arabic dual word
    forms. "خلال دقيقتين" stays; "2 دقيقة" would be ungrammatical (singular after 2).
- Arabic body line-height **≥ 1.6**.

## Direction
- RTL with **CSS logical properties only**; directional icons flip; numbers and phone numbers stay LTR.

## Flows
- Booking: **at most 4 steps**, a named progress indicator, and a **summary card before any irreversible action**.
- Patient home **leads with the next appointment**.

## Controls and forms
- Touch targets **≥ 48 px**.
- Labels **above** fields; inputs **≥ 16 px** text; errors with an **icon and `aria-describedby`**.
- **WCAG 2.2 AA**.

## Known violations (to fix in a frontend slice)
- The patient navigation uses the **banned light gradient behind text and icons**.

## Process
- Every frontend slice is routed to the UI designer's checklist review and the front-end engineer's review (D-55) before it is reported done.
- The front-end engineering standard is being written; it will be added here when it arrives.
