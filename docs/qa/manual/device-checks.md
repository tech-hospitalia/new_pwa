# Physical-device run sheet (gates 3b-2, 3b-4, 3b-5, 3b-10, 3b-11)

Who: QA tester. Where: staging or a tester-reachable build with **synthetic** accounts only (never real patients).
Devices (record exact versions): ≥1 Android phone with current Chrome; ≥1 physical iPhone with current iOS Safari.
Accounts: two synthetic patients per tenant (e.g. Synthetic Patient-A and Patient-A2 on tenant A; Patient-B on tenant B).
Evidence per case: device model, OS version, browser version, date/time, tester, result (PASS/FAIL), screen recording or
screenshots showing synthetic data only. A missing device is a **gap**, never a pass. Automated Chromium results do not count here.

## A. Install (3b-2)
| # | Device | Steps | Expected | Result |
|---|---|---|---|---|
| A1 | Android Chrome | Open tenant A patient site → menu → Install app | Tenant name and icon; opens standalone (no address bar) at the home page | |
| A2 | iPhone Safari | Share → Add to Home Screen | Tenant name and icon; opens standalone | |
| A3 | both | Install tenant B too | Two separate apps with their own names/icons; neither shows the other tenant's data | |

## B. Offline and reconnect (3b-4)
| # | Steps | Expected | Result (Android / iPhone app) |
|---|---|---|---|
| B1 | Signed in, airplane mode on, open My appointments | Generic offline page only; no names, times or services | |
| B2 | Airplane mode on inside an open booking review → tap Confirm | "Checking your booking…" then a connection message; nothing confirmed while offline | |
| B3 | Airplane mode off → open My appointments | Fresh server data; no duplicate booking | |

## C. Sign-out and next user (3b-5)
| # | Steps | Expected | Result |
|---|---|---|---|
| C1 | Patient-A signs out in the installed app; Patient-A2 signs in | No Patient-A name, booking, note or profile visible anywhere, including after Back | |

## D. Back/Forward privacy — 18 cases (3b-10)
Trigger × network × context = 3 × 2 × 3. Triggers: **sign-out**; **session expiry** (wait for expiry on staging or have the
platform team shorten it for the synthetic account); **revocation** (admin revokes the patient role). Network: online / offline.
Contexts: Android Chrome, iPhone Safari, iPhone Home Screen app. Steps: open My appointments and Profile → apply trigger →
press Back (Android) or swipe back (iOS) twice, then Forward once.
Expected: previous private content never appears, even briefly. Result is the sign-in page, the signed-out home, or the offline page.

| # | Trigger | Network | Context | Result | Evidence ref |
|---|---|---|---|---|---|
| D1 | sign-out | online | Android Chrome | | |
| D2 | sign-out | offline | Android Chrome | | |
| D3 | sign-out | online | iPhone Safari | | |
| D4 | sign-out | offline | iPhone Safari | | |
| D5 | sign-out | online | iPhone Home Screen | | |
| D6 | sign-out | offline | iPhone Home Screen | | |
| D7 | expiry | online | Android Chrome | | |
| D8 | expiry | offline | Android Chrome | | |
| D9 | expiry | online | iPhone Safari | | |
| D10 | expiry | offline | iPhone Safari | | |
| D11 | expiry | online | iPhone Home Screen | | |
| D12 | expiry | offline | iPhone Home Screen | | |
| D13 | revocation | online | Android Chrome | | |
| D14 | revocation | offline | Android Chrome | | |
| D15 | revocation | online | iPhone Safari | | |
| D16 | revocation | offline | iPhone Safari | | |
| D17 | revocation | online | iPhone Home Screen | | |
| D18 | revocation | offline | iPhone Home Screen | | |

## E. Lost response (3b-11)
| # | Steps | Expected | Result (Android / iPhone) |
|---|---|---|---|
| E1 | Tap Confirm booking and switch airplane mode on immediately | After reconnecting: exactly one confirmed booking; app shows the true status | |
| E2 | Same during Reschedule | One move; correct new time; clinician schedule shows one booking | |
| E3 | Same during Cancel | Cancelled once; no duplicate notification | |

## F. Update (3b-6, device part)
| # | Steps | Expected | Result |
|---|---|---|---|
| F1 | With the installed app open on a half-filled form, deploy a new build to staging | "A new version is available" appears; the form is not lost until Update now is tapped | |
