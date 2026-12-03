# Screen-reader and manual accessibility audit (gate 3b-7, WCAG 2.2 AA target)

Who: accessibility reviewer plus native Arabic and English screen-reader users. Automated axe checks cover only part of
WCAG; this manual audit is required before pilot. Record assistive technology and version, browser, OS, language, tester.

| Pair | Arabic | English |
|---|---|---|
| NVDA + Firefox or Chrome (Windows) | | |
| JAWS + Chrome (Windows) | | |
| VoiceOver + Safari (iPhone) | | |
| TalkBack + Chrome (Android) | | |

## Journeys (run each in both languages)
1. Patient: browse services → book (choose day and time) → review → confirm → My appointments → cancel (dialog) → reschedule.
2. Patient: profile → notification choices → download my data → request deletion.
3. Patient: shared visit summary on an appointment.
4. Clinician: schedule → open visit → write and save note → sign (confirmation) → share → add and share an addendum.
5. Admin: branding draft → contrast report → publish → restore; domains; onboard clinician; privacy requests.
6. Offline page and the update prompt.

## For every screen
Headings and landmarks announced in order; every control has a meaningful name in the current language; focus visible and in
reading order (right-to-left in Arabic); errors and status messages announced (live regions); dialogs trap and return focus;
200 % and 400 % zoom without loss of content or horizontal scrolling; target size; no information by colour alone.

## Result sheet
| Journey | Pair | Language | Issues (WCAG SC, severity) | Tester | Date |
|---|---|---|---|---|---|

Sign-off: accessibility reviewer ______ date ______ (pilot blocker until signed).
Clinical and legal sign-offs use `docs/uat-checklist.md` and the counsel items in `docs/compliance-responsibility-matrix.md`.
