# ADR-0009 — Legacy parity: read-only review, no reuse

Status: **accepted** (Mohamed, 2026-11-30) · Supersedes nothing · Related: CLAUDE.md §1, `docs/legacy-parity.md`

## Context
CLAUDE.md §1 makes this a greenfield product and forbids inspecting legacy repositories. On 2026-11-30 the owner authorized a
**read-only** review of exactly one legacy project, `gitlab.com/hospitalia/website`, to check that no patient workflow is lost.

## Decision
- The review is pinned to `master@2794e85e4e1fc850da422485b89bc710dad338b0`. Only static tracked source was read. Nothing was cloned,
  built or run, and env files, deploy config, lockfile, data and secrets were not read.
- No legacy code, copy, assets, configuration, dependencies, endpoints or data enter this repository. The matrix records
  workflows and one decision each: keep, redesign, defer, exclude or new.
- Other legacy repositories (provider app, admin panel) stay out of scope unless separately authorized.
- Legacy migration remains out of scope (CLAUDE.md §1, phases 4–6).

## Consequences
Keep 4, Redesign 8, Defer 10, Exclude 1, New 1 on master, plus 2 dev-only items deferred and unverified. Deferred items need their
stated precondition before any work. The excluded patterns (JS-readable token, client-supplied user ID, third-party chat) are recorded
so they are not reintroduced.
