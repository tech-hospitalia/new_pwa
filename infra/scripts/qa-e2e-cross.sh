#!/usr/bin/env bash
# Functional E2E suites on Firefox and WebKit, one Playwright invocation per engine so the global setup (database reset of
# synthetic Phase 2+ data) runs before each engine; running both in one invocation let the second engine inherit the first
# engine's bookings, profiles and services. Exit non-zero if either engine fails; both always run.
cd "$(dirname "$0")/../.."
status=0
for engine in firefox webkit; do
  echo "=== ${engine} ==="
  QA_ENGINES=firefox,webkit pnpm exec playwright test --trace off --project "${engine}" || status=1
  [ -f playwright-report/results.json ] && cp playwright-report/results.json "playwright-report/results-${engine}.json"
done
exit $status
