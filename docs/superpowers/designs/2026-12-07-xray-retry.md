# Xray core retry for profile checks

## Problem
`withProxy()` starts xray and hands the loopback proxy to a callback. If the
core dies before/during `probeDelay()` or `serviceCheckService.check()`, the
current code converts that infrastructure failure into a *server* verdict:
`session === null` → `lastReachable = false`; a mid-check failure is swallowed
by `ServiceCheckService.check()` as `null` per URL → `serviceIds = []` and a
false anycast loss. Spec in `PLAN.md:67-68` says keep previous result on
xray/session failure. Code violates it.

## Goal
A crash of the local xray core must retry the **whole** check for that one
profile until a trustworthy verdict is available (max 3 attempts). A genuine
server result (delay null because server refuses the ping, or a 403/404/5xx
from a test URL) is still a valid verdict — retries are only for core/session
failures.

## Decisions (approved by partner)
- Max 3 attempts per profile, small delay between attempts.
- If all 3 attempts fail: keep `lastReachable`, `lastLatencyMs`, `serviceIds`,
  `servicesCheckedAt` untouched; update `lastScannedAt` and log. Never write a
  server verdict derived from a dead core.
- Success = full check: `probeDelay()` returns (even `null` = genuine server
  failure is a valid state) **and**, when the service check is due,
  `ServiceCheckService.check()` completes without a proxy/session error.
- A core death during URL checks invalidates `okUrls`; do not persist an empty
  `serviceIds` from it.
- `probeDelay()` must catch axios errors and signal "core/session failed"
  distinctly from a real 200/204 vs non-2xx measurement.

## Scope
- `backend/src/scanner/xray-delay.service.ts`: distinguish session failure;
  keep `withProxy` cleanup; add a typed signal for proxy/session errors.
- `backend/src/scanner/scanner.service.ts`: wrap per-profile xray check in a
  bounded retry loop; only persist a verdict from a trustworthy session.
- `backend/src/scanner/service-check.service.ts`: distinguish transport/proxy
  failure from an HTTP non-2xx answer so a mid-check core death is not treated
  as an empty but successful result.
- Tests: TDD first — failing tests for (1) core dies in `probeDelay`, (2) core
  dies during URL checks, (3) all attempts exhausted keeps last known state,
  (4) genuine non-2xx remains a valid verdict.
- Docs: `PLAN.md` note about retry semantics.

## Out of scope
- Changing the 5-minute cron interval or concurrency.
- TCP fallback path (xray binary missing) — unchanged.
- Anycast scoring window semantics — unchanged.

## Verification
`pnpm --filter backend test` (Jest), then targeted scan tests.
