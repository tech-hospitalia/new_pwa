# ADR-0015 — Shared rate limiting (ElastiCache for Valkey) before more than one API task

- **Status:** **decided** — advisor, 2026-12-02 21:38 Cairo (D-60), **amended** by the advisory board's R6 (advisor-approved 2026-12-02,
  D-64). Implementation in progress, test-first — **slice 1 built, verification pending** (board R15, D-70; see Implementation status). **Not done until staging verifies the ALB lockdown** (D-16, D-52 (3)).
- **Owner:** engineering · **Related:** D-02, D-13, D-14, D-16, D-33, D-51 (9), D-52, D-60, D-64, R-23, R-27 · **Finding:** E-4
- **Moved:** this file was `docs/decisions/adr-0015-shared-rate-limiting.md` (short proposal); it is now the full ADR.

## 1. Context
Five limiters live in each API process's memory (`apps/api/src/http/rate-limit.ts`, fixed window):

| Limiter | Limit | Key today |
|---|---|---|
| Sign-in start and callback | 20 / min | tenant + client IP (R-27, signed by the BFF) |
| Availability | 120 / min | tenant + client IP |
| Booking holds | 30 / min | user |
| Patient search (D-33) | 30 / min | user |
| Data export | 5 / h | user |

With N API tasks each limit becomes N times larger, and every deploy resets it, so the recorded limits do not hold. Hence the interim
rule: **run exactly one API task until this ADR is implemented** (record in the deployment runbook).

## 2. Decision

### 2.1 Store and isolation (D-60 (a), R6 (3))
- **Amazon ElastiCache for Valkey**, private subnets, **TLS in transit**, **encryption at rest**, authentication by a standard **ACL user /
  AUTH token** from the secret store; reachable from the API only — never from the web tier.
- **Portability (D-68):** the API talks to a **Valkey-compatible endpoint** over the standard protocol (`ioredis`), configured from plain
  environment variables (`RATE_LIMIT_STORE_URL`, credentials from the secret store). No ElastiCache-specific API or IAM-only auth in the
  critical path, so Huawei Cloud's Redis-compatible Distributed Cache Service (or any Valkey/Redis) can serve it unchanged. Paging alarms
  are raised from exported metrics, not from code that calls a cloud API.
- **A dedicated cluster for rate limiting.** A key prefix is not isolation: limiter bursts must never evict or starve other data. Sessions
  are in PostgreSQL today; any future cache gets its own cluster.
- `maxmemory-policy noeviction` — a full limiter store refuses writes (→ degraded mode, §2.5), it never silently drops counters.
- **Topology (proposed for advisor decision):** production — replication group, 1 primary + 1 replica in two AZs, automatic failover;
  staging — a single node, with that limitation recorded (R7).

### 2.2 Algorithm (D-60 (b))
- **Sliding-window counter** in **one atomic Lua script** (`EVALSHA`, one round trip): current and previous fixed-window counts, weighted
  by the elapsed fraction. Script loaded at start-up; `NOSCRIPT` → reload once.
- **Approximation error (documented):** the sliding-window counter assumes requests in the previous window were evenly spread; worst case it
  admits up to the limit plus the share of the previous window's burst that falls inside the sliding interval — bounded by one window's
  limit in the pathological case, typically a few per cent. Acceptable for abuse limits; not used for billing.
- **Clock:** the window position uses the **Valkey server's time** (`TIME` inside the script), so API task clock skew cannot split or merge
  windows.

### 2.3 Keying layers (D-60 (c), R6 (1))
Three distinct layers, each its own key — not one key shape:

| Layer | Key | Purpose |
|---|---|---|
| Per-user | `rl:{tenant}:{limit}:u:{userId}` | signed-in endpoints (booking, search, export); `userId` is the **stable internal id — never email or phone** |
| Per-tenant aggregate | `rl:{tenant}:{limit}:t` | one tenant's burst cannot exhaust shared capacity (and is the isolation test) |
| Per-endpoint | `rl:{tenant}:{endpoint}:…` | separate budgets for login, OTP, booking, search |
| Per-IP (coarse shield) | `rl:{tenant}:{limit}:ip:{hmac(ip)}` | pre-sign-in only, **high** threshold (NAT/CGNAT-safe); IPv6 keyed by /64 |

- The D-51 (9) `unresolved` group is its own subject.
- **Client IP is HMAC-hashed** (minimum necessary; no raw addresses stored). **HMAC key rotation plan:** keys in Secrets Manager with an id;
  rotation **resets all per-IP counters** (new hashes) — documented, done in a quiet window, and it raises an alarm so a reset is never silent.

### 2.4 Authentication endpoints (R6 (1))
- Per-IP fail-closed on sign-in is **not** used as the main control: behind Saudi/Egyptian clinic and hospital NAT or carrier-grade NAT one
  shared egress IP would lock a whole clinic out.
- Sign-in uses a **per-account key** (stable user id, known after the IdP exchange in the callback; OTP and password attempts themselves are
  counted by the IdP) plus the coarse per-IP shield.
- **Unlock path (documented):** a locked account unlocks automatically when its window passes; a tenant admin can clear it earlier from the
  admin site (audited, `rate_limit.unlock`, no reason text stored); support escalation follows the incident runbook.

### 2.4a Initial limit values (advisor, 2026-12-02 22:53 Cairo)
**Initial values, tunable through configuration — never hard-coded** (each read from an environment variable with these defaults, validated
at start-up; changing one is a deployment, not a code change):

| Limit | Initial value | Setting |
|---|---|---|
| Per tenant, sign-ins (aggregate) | **600 per minute** | `RATE_LIMIT_TENANT_SIGNIN_PER_MIN` |
| Per account, failed sign-in callbacks | **10 per 15 minutes**, then **locked until the window passes**; a tenant admin can unlock earlier (audited) | `RATE_LIMIT_ACCOUNT_FAILURES` / `RATE_LIMIT_ACCOUNT_WINDOW_MIN` |
| Per address (coarse shield, pre-sign-in) | **300 per minute** — a clinic sharing one address is never locked out | `RATE_LIMIT_IP_PER_MIN` |

The per-endpoint limits of §1 (availability 120/min, booking 30/min, search 30/min, export 5/h) keep their current values and become
configurable in the same way. Implemented in slice 2.

### 2.5 Degraded mode (D-60 (d), R6 (2))
- Called **degraded mode**, not fail-open.
- **Hard timeout budget:** single-digit milliseconds per limiter call (fail fast; the limiter must never add p99 latency to patient flows).
- **Circuit breaker:** after repeated failures the store is skipped for a cool-down, then probed.
- While degraded, every endpoint uses the **existing per-task in-memory limiter** — sign-in endpoints never become unlimited ("fail closed to
  local limits"), other endpoints keep their local limits too.
- **Paging alarm**, not a log line: entering degraded mode pages on-call (CloudWatch metric → alarm → SNS/PagerDuty).

### 2.6 Prerequisite (D-60 (e))
Per-client keys are only as good as the client IP: the **ALB must accept CloudFront traffic only** (prefix list **and** secret origin
header, D-16, written in `infra/terraform/aws/modules/edge`). **This ADR is not done until staging verifies that lockdown.**

### 2.7 Rollout
1. **Shadow:** the Valkey limiter runs beside the in-memory one, decisions logged, in-memory still enforcing.
2. **Discrepancy threshold:** cut over only after a defined period (proposed: 7 days of staging traffic) with disagreement below a set
   threshold (proposed: < 1 % of decisions, none on sign-in).
3. **Cutover:** Valkey enforces; in-memory remains only as the degraded-mode fallback.
4. **CI check:** a test fails if any limiter is constructed outside the shared-limiter module (the old per-controller in-memory limiters
   are deleted, not left beside it).

## 3. Test plan (R6 (4); all against a **real Valkey**, never a mock)
- A limit shared by two API instances (the reason for this ADR).
- Window boundaries and the documented sliding-window approximation; clock skew between tasks (server-time windows).
- Lua atomicity under contention (parallel requests never exceed the limit).
- Per-user, per-tenant aggregate and per-endpoint independence; **tenant isolation** — tenant A bursting never throttles tenant B.
- Hashed client addresses (no raw IP in any key) and **HMAC rotation** (counters reset, alarm raised).
- **Valkey killed mid-flight:** timeout budget respected, degraded mode entered, local limits enforced, alarm metric emitted; recovery.
- **Multi-AZ failover** (staging/production topology) and **WAF-vs-API double counting** (the edge WAF rate rule and the API limiter must
  not both count the same budget) — staging.
- **Load test at 10× expected traffic** — staging.
- Local: Ubuntu `valkey-server` 7.2.14; CI: pinned `valkey/valkey` service container; client `ioredis` 6.1.1 (advisor-approved; `iovalkey`
  0.4.0 rejected as pre-1.0).

## Implementation status
- **Slice 1 (2026-12-02, local; CI pending):** `SharedLimiter` in `apps/api/src/http/rate-limit.ts` — one per API instance through dependency
  injection (`LIMITER`), atomic sliding-window Lua script on the store's clock, keys `rl:{tenant}:{limit}:{subject}` with HMAC-hashed client
  addresses and a key id (rotation), user subjects by internal id, the D-51 (9) `unresolved` subject, degraded mode (timeout budget, circuit
  breaker after 3 failures for 10 s, local per-task limits, `rate_limit_degraded` event for the paging alarm), shadow mode with
  `rate_limit_discrepancy`, modes `memory` / `shadow` / `enforce` (`RATE_LIMIT_MODE`; `enforce` and `shadow` need `RATE_LIMIT_STORE_URL`
  and `RATE_LIMIT_HASH_SECRET`; production requires `rediss://`). Client: `ioredis` 6.1.1. All six call sites converted. Default remains
  `memory` until staging (one API task meanwhile).
- **Slice 2 (2026-12-03, local; D-75):** per-tenant aggregate on every sign-in start (`signin_tenant`, default 600/min, subject `{kind: 'tenant'}`); per-account limit on **completed IdP sign-ins** (`account_signin`, default 10 per 15 min — the API never sees password or code failures, the IdP counts those) that **locks the account on that tenant** in PostgreSQL (migration 0020: `app.account_locks`, FORCE RLS, tenant-admin read/unlock policies, definer functions `app.account_lock_active` and `app.lock_account`; audited `auth.account_locked`; lock 30 min by default, `RATE_LIMIT_ACCOUNT_LOCK_MINUTES`, 0 = until unlocked). The lock lives in PostgreSQL, not the store, so a store failover cannot lift it. Admin unlock `POST /api/v1/admin/accounts/{userId}/unlock` (permission `account.unlock`; sign-in within 10 minutes; audited allowed or denied; restarts the counter through `SharedLimiter.reset`). Every limit is configuration: `RATE_LIMIT_<NAME>=limit/seconds`, validated at start-up. Tests: `tests/integration/account-lock.test.ts` (11, red first), `apps/api/src/config/env.test.ts`. Values approved by the advisor (D-80: 10 per 15 min, 30-min lock). Open: the browser suite sets a high per-account value (it signs the same synthetic staff in dozens of times); dedicated store Terraform and staging tests.
- **R15 gap closure, part 1 (2026-12-02, local; D-74):** (1) **hard single-digit-ms timeout** — production rejects `RATE_LIMIT_TIMEOUT_MS`
  above 9 (`env.test.ts`); a real-Valkey test with a *hanging* store (connection open, nothing returned — a stalled relay) shows each call
  is cut at the 8 ms budget and, once the breaker opens, the store is not called at all (`shared-limiter.test.ts`; mutation-checked: a 20×
  longer timeout fails it at 160 ms); (2) **Fix 4 guard in CI** (`apps/api/src/http/rate-limit-guard.test.ts`, `checks` job) — the
  in-memory limiter is no longer exported, is constructed only inside the shared limiter's fallback, and every limited endpoint goes
  through the injected shared limiter; (3) **Fix 3 evidence (code side)** — only this module opens a store connection and sessions stay in
  PostgreSQL; the dedicated cluster itself is Terraform still to write; (4) **stable internal user id** — a per-user subject that is not a
  UUID (an email, a phone number) is refused at run time, and every per-user call site passes `actor.userId`; (5) **HMAC rotation alarm**
  — each instance records the active key id in the store on its first call and raises `rate_limit_hash_key_rotated` (key ids are labels,
  not secrets) when it changed (real-Valkey test).
- **Next slice:** per-account sign-in key and unlock path (§2.4), per-tenant aggregate caps (values to decide), WAF double-counting,
  multi-AZ failover and 10× load test (staging), the CI check deleting in-memory limiter construction outside this module (after cutover),
  the ElastiCache Terraform.

## 4. Alternatives considered
- **PostgreSQL UNLOGGED counter table** (this ADR's first proposal): no new infrastructure, but adds a write per limited request to the
  clinical database and cannot meet a single-digit-millisecond budget under load. Superseded.
- **AWS WAF rate-based rules only:** good outer shield per IP, but cannot express per-user, per-tenant or per-endpoint limits. Kept as the
  outer layer (with the double-counting test).
- **Sticky sessions:** do not help (limits are per key, not per connection).
- **iovalkey 0.4.0** client: rejected (pre-1.0).

## 5. Consequences
- New infrastructure (a dedicated Valkey cluster) with its own credentials, alarms and Terraform; one network round trip per limited request
  within a strict budget.
- The interim single-API-task rule ends only after cutover **and** the staging ALB lockdown check.
