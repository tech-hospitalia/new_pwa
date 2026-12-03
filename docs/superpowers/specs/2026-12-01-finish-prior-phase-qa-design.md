# Finish QA for Phases 0–4: short design (approved by Mohamed 2026-12-01)

**Intent:** Bring QA for Phases 0–4 to a finished state: every gate either evidenced or explicitly handed to the person who must
run it. Finishing does not turn human-only gates into passes.

**Decided by Mohamed:** push `qa/pwa-qa-setup` and add a GitLab CI job for Firefox and WebKit (the CI image ships them). No
merge, no deploy, no product behaviour changes, no R-27 fix.

**Approaches considered:** (a) close only the automatable gaps here and leave cross-browser BLOCKED; (b) also run Firefox/WebKit
in CI (chosen); (c) install engines locally (rejected: this environment must not run `playwright install`).

**Scope (my calls, each stated):**
1. CI job `e2e-cross` mirroring `full-stack`; `*.localhost` names mapped in the job's `/etc/hosts` because non-Chromium engines
   and Node use the system resolver. The job is a normal (blocking) job: failures stay visible, no `allow_failure`, no retries.
2. 3b-6 update test: simulate a new deployment by changing the patient app's build id during the test (restored afterwards),
   then assert the prompt appears, no reload happens before the user accepts, and old caches are removed.
3. 3b-8 lab performance on emulated mid-range Android (Chromium CPU 4× + slow 4G via CDP) with no new dependency; reported as LAB,
   compared with CLAUDE.md targets (LCP ≤ 2.5 s, CLS ≤ 0.1, TBT as INP proxy ≤ 200 ms); misses go to the defect register.
4. AT16 local restore drill on the synthetic test database: dump → restore into a separate database → compare per-tenant counts,
   references, FORCE RLS, audit chain; time it. A local drill, not a staging drill.
5. `audit:verify` executed against the test and restored databases.
6. Manual run sheets for real devices, screen readers and clinical/legal sign-off.
7. Registers and release report updated with the new evidence.

**Anti-goals:** weakening assertions, hidden retries, counting emulation as device proof, touching production, using credentials.
