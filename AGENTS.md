# Agent guardrails (aligned with CLAUDE.md)

1. Greenfield only. Never inspect, clone or import legacy Hospitalia code, data or credentials.
2. Synthetic data and sandbox services only. No production access, real PHI, real payments or real notifications. Never deploy.
3. No secrets in commits, logs, prompts, client bundles or test output. `.env` is generated locally and git-ignored.
4. Tenant isolation is a release blocker: every tenant-owned table has `tenant_id`, FORCE RLS and a test; runtime code uses
   `Database.withTenant()` only. New SECURITY DEFINER functions require an ADR.
5. Do not disable failing tests, type checks, lint rules or security controls to pass a gate. Parameterized SQL only.
6. Blocked integrations stay disabled server-side; never simulate success (no fake Stream tokens, no fake payment confirmations).
7. Before ending a session: update `docs/STATUS.md`, requirement statuses and test evidence with real command output.
