# 02 — Legacy feature inventory (`hospitalia/website`)

Pinned: `master` `2794e85e4e1fc850da422485b89bc710dad338b0` (default, 2021-07-31) and `dev` `9a8278d5db0c044086aa5356c497b6d9fa0e8df6`
(2022-03-23). Read-only static source review (2026-12-01, four parallel read-only investigations + earlier review in
`docs/legacy-parity.md`). Citations are `commit/path:line` in the legacy repository. The legacy **backend is not in this repository
and not authorized**: server behaviour (ownership checks, pricing, status codes) is unverifiable and marked UNCONFIRMED.

Architecture: Create React App 4 (React 17), Redux + thunk, react-router 5, axios with base URL from `REACT_APP_API_BASE_URL`
(`2794e85/src/axios.js:8`), i18next (ar default/fallback), bootstrap-v4-rtl. Envelope `{statuscode, statusmessage, responseobject}`.
`package.json`, `public/index.html` and `src/axios.js` are identical on both branches.

## Patient workflows (both branches unless noted)
| ID | Workflow | Evidence | Business rules / notes |
|---|---|---|---|
| LEG-AUTH-001 | Registration with phone OTP | `RegisterForm.js:26-34`; `store/actions/auth.js:54-62`; `Register.js:43-49` | name letters only `/^[A-Za-zؠ-ي]+$/`; phone `/^\d{11}$/`; password ≥8 alnum with digit+lowercase; email optional (empty replaced by `something@something.com`, `Register.js:33-35`); `POST /accounts/create` (fixed `UserRole` GUID); 5-digit OTP `POST /accounts/ConfirmPhone`; "resend" link has no handler (`RegisterVerificationForm.js:114`); no auto-login |
| LEG-AUTH-002 | Login | `LoginForm.js:16-19`; `auth.js:6-14` | 11-digit phone + password; `POST /accounts/Login` with placeholder `FCM:"dfkdff"`; dev adds `?redirectToURL` (`9a8278d/src/modules/auth/pages/Login/Login.js:24-26`, unvalidated) |
| LEG-AUTH-003 | Forgot password (phone OTP) | `ForgetPassword.js:56-62,120-125`; `auth.js:127-162` | OTP held client-side until `POST /accounts/resetcustpassword` |
| LEG-AUTH-004 | Session and logout | `store/middlewares.js:4-28`; `App.js:72-110`; `axios.js:12-40` | JS-readable cookies `token`, `currentUser`, `profileImg`, `username` (phone), `clientID`, no Secure/SameSite/expiry; `Authorization: FAKE_TOKEN` when anonymous; no server logout; 401 does not sign out; Redux profile/health state not cleared |
| LEG-I18N-001 | Arabic/English, RTL | `init.js:3-6`; `i18n/i18n.js:20-21`; `App.js:80-104` | default `ar`; dir set by JS; RTL Bootstrap always loaded; switching reloads; `LangID` 2/1 query param; ~207/208 keys (one key missing in en) |
| LEG-CAT-001 | Service categories | `store/actions/common.js:27`; `LandingPage.js:91-95` | `GET /Service/st` (`location_type` 1 = home, 2 = online); hardcoded copy by ids 1–5 (`BookingService.js:180-218`) |
| LEG-CAT-002 | Specialities with fee | `bookingService.js:36-75` | `POST /Service/spec`; `Fee`, `Currency`; login modal before booking (`BookingService.js:71-83`) |
| LEG-BOOK-001 | Book with date/time | `BookingServiceForm.js:187-207,528-578`; `utils/utils.js:5-52` | 15-min slots 10:00–22:00, today from now+120 min, none after 19:45; home visits AM/PM only; advisory working-hours banner 10–23 (non-blocking); no provider selection, no conflict handling client-side; `POST /ServiceRequest/submitrequest` (no error branch) |
| LEG-BOOK-002 | Condition description | `BookingServiceForm.js:586-592` | required free text `ConditionDescription` |
| LEG-BOOK-003 | Booking image attachments | `BookingServiceForm.js:153,190` | **UI-only**: previewed, `AttachedImage:[]` always sent |
| LEG-HOME-001 | Home-visit address + map | `BookingServiceForm.js:84-105,391-420`; `modules/shared/Map/Map.js:46-48` | geolocation + Google Maps (key from env); lat/lng default 0 |
| LEG-PAY-001 | Payment method choice | `BookingServiceForm.js:57-60,88-92,200` | cash=1/online=2 flag only; **no gateway**; online forced for type 2 |
| LEG-PROMO-001 | Promo code | `BookingServiceForm.js:214-232,494-499` | `POST /promocode/apply?promoCode=` (not encoded); discount display-only; `Fee` always full price |
| LEG-NOTIF-001 | Order status list | `store/actions/profile.js:221-235`; `OrderStatusCard.js:69-107` | `POST /mng/usernotificationslist`; `NotificationType` 1–7 = order status (labels from backend), 8 = general |
| LEG-NOTIF-002 | General notifications | same | no read/unread handling; no push (FCM placeholder only) |
| LEG-RATE-001 | Rate completed request | `OrderStatusCard.js:44-45`; `RateModal.js:72`; `profile.js:260-268` | type 3 only; stars + comment required |
| LEG-BOOK-004 | Cancel / reschedule | — | **absent** in legacy |
| LEG-PROF-001 | View profile | `profile.js:8`; `Account.js:79-104` | `GET /users/getprofile?UserID=<cookie clientID>` (client-supplied id) |
| LEG-PROF-002 | Update profile | `profile.js:21-46`; `EditAccount.js:11-37` | names, birth date, gender, blood type, height, weight, smoker, alcohol, address (`text$lat,lng`); email editable but never sent |
| LEG-PROF-003 | Profile photo | `profile.js:64-73`; `AccountHeader.js:24` | multipart upload, no type/size check |
| LEG-MED-001 | Health info | `HealthyForm.js:203-225,395` | blood type lookup `GET /lookups/BpTs`, height/weight required |
| LEG-MED-002 | Medical history notes | `profile.js:176-193` | fixed `requestID` GUID; `diagnosis` sent as a timestamp |
| LEG-MED-003 | Current medications | `profile.js:156-174` | fixed `requestID`; `dosageNote` sent as a timestamp |
| LEG-MED-004 | Family diseases | `Healthy.js:86-97`; `profile.js:139-153` | stored through the *symptom* endpoints |
| LEG-MED-005 | Medical attachments | `HealthyAttachmentForm.js:52-58` | **UI-only**: never sent (`attachments: []`) |
| LEG-CALL-001 | Call request (signed in) | `store/actions/callRequest.js:11-16`; `CallRequest.js:39-46` | `POST /ServiceRequest/usercallrequest {PhoneNumber}`; symptom checkboxes UI-only (`CallRequestForm.js:18-38`) |
| LEG-CALL-002 | Guest call request with OTP | `callRequest.js:29-50`; `CallRequestPhoneForm.js:80` | name/phone/terms; `POST /mng/resendotp` then `/ServiceRequest/callrequest` |
| LEG-JOIN-001 | Join us (clinician application) | `JoinUsForm.js:32-55,72-74`; `Footer.js:64-72` | **UI-only**: validated form logs to console; footer link disabled |
| LEG-TERMS-001 | Terms and conditions | `TermsPage.js:31,57` | `GET /mng/gettermsandconditions`, HTML rendered unsanitised |
| LEG-SUB-001 | Newsletter subscribe | `Footer.js:6`; `FooterInput.js:8` | **UI-only / not rendered** |
| LEG-ART-001 | Medical articles | `Footer.js:75` | external link to the blog |
| LEG-INST-001 | Installment financing (dev only) | `9a8278d/src/modules/installment/**`; `9a8278d/src/store/actions/installments/*.js:7` | major → centre → operation → months (6/9/12/18/24) → `POST /installement/submit` |

## Integrations and client behaviour
| ID | Item | Evidence | Notes |
|---|---|---|---|
| LEG-INT-001 | Google Maps (`@react-google-maps/api` ^2.1.1) | `Map.js:3,46-48` | sends location/searches to Google |
| LEG-INT-002 | Facebook Messenger chat (`react-messenger-customer-chat` ^0.8.0) | `App.js:22,179-183` | on every page incl. health pages |
| LEG-INT-003 | Firebase Analytics 8.7.1 (CDN) | `public/index.html:51-73` | analytics on every page; browser API key literal at `:61` (value not reproduced) |
| LEG-INT-004 | Push notifications | `auth.js:9` | not implemented (placeholder FCM token) |
| LEG-PWA-001 | Manifest / service worker | `public/manifest.json:2-24`; `src/index.js` | CRA boilerplate manifest ("Create React App Sample"); **no service worker**, no offline |
| — | Video, payment gateway | — | none present |

## Legacy security and quality observations (descriptive)
Client-supplied subject ids (`clientID`/`UserID`/`customerID`) on profile, health and booking calls; client-supplied `Fee`;
placeholder tokens (`FAKE_TOKEN`, FCM); fixed GUIDs on health writes; JS-readable token cookies; unsanitised server HTML; third-party
scripts on health pages; 91 `<img>` without `alt`; errors not announced (no `role="alert"`); `console.log` of medical data
(`HealthyAttachmentForm.js:175,179`). These patterns are **excluded** from the new application (`docs/legacy-parity.md`).

## Provider / admin workflows
None in this repository. Other legacy projects (provider app, admin panel) exist but are **not authorized** → BLOCKED.
