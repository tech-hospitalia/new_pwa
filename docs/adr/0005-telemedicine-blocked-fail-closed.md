# ADR-0005: Telemedicine disabled and fail-closed until Stream sandbox is available

- Status: accepted (2026-11-28)
- Context: Stream hosts are denied by network policy and no sandbox credentials exist. CLAUDE.md forbids simulated video.
- Decision: `packages/telemedicine` exposes only the typed port; `/api/v1/appointments/:id/telemedicine/*` routes exist and return
  `503 FEATURE_DISABLED` regardless of tenant flags while `STREAM_API_KEY`/`STREAM_API_SECRET` are absent. Stream SDKs are not installed.
- Reversal: when network + credentials + owner approval are available, implement per CLAUDE.md §8 and replace this ADR.
