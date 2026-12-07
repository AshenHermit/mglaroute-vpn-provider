# Implementation plan: xray retry for profile checks

Spec: `docs/superpowers/designs/2026-12-07-xray-retry.md`.
Engineer: implement in order, run tests after each step, commit per task.

## Files
- modify `backend/src/scanner/xray-delay.service.ts`
- modify `backend/src/scanner/service-check.service.ts`
- modify `backend/src/scanner/scanner.service.ts`
- modify `backend/src/scanner/scanner.service.spec.ts`, `service-check.service.spec.ts`,
  `xray-delay.service.spec.ts`
- modify `PLAN.md`

## Task 1 — TDD: session-error signal for probe
1. In `backend/src/scanner/xray-delay.service.spec.ts` add test: `axios.get`
   rejects with `ECONNRESET` → `probeDelay()` rejects with
   `XraySessionError` (named export), not a raw error.
2. Run `pnpm --filter backend test -- xray-delay.service.spec.ts` → expect fail.
3. In `xray-delay.service.ts` export class `XraySessionError extends Error`.
   Wrap the two `axios.get` calls in `probeDelay()`:
   ```ts
   try { response = await axios.get(...) } catch (err) {
     throw new XraySessionError((err as Error)?.message ?? String(err));
   }
   ```
   Keep status semantics: 200/204 adds sample; else no sample.
4. Run focused test → pass.

## Task 2 — TDD: service-check distinguishes proxy death from HTTP failure
1. In `service-check.service.spec.ts` add test: axios rejects with
   `ERR_PROXY_CONNECTION_FAILED` → `check()` rejects with `XraySessionError`
   (imported), instead of returning empty set.
2. Run focused test → fail.
3. In `service-check.service.ts`: on per-URL catch, if `err instanceof
   XraySessionError` OR error code/message matches
   `/ECONNRESET|ECONNREFUSED|ERR_PROXY|socket hang up|network/i`, throw
   `XraySessionError`. HTTP non-2xx already yields `null` via `validateStatus`
   → keep that as a valid verdict.
4. Run focused test → pass; ensure existing 403/404 test still passes.

## Task 3 — TDD: bounded retry in scanner (core behavior)
Constants in `scanner.service.ts`: `XRAY_RETRY_ATTEMPTS = 3`,
`XRAY_RETRY_DELAY_MS = 100` (module-level, not DB setting).
In `scanProfile()`:
```
for attempt in 0..2:
  try:
    session = await withProxy(profile, timeoutMs, async proxy => {
      delay = await probeDelay(proxy, timeoutMs)   // may throw XraySessionError
      if (delay === null || !due) return { delay, okUrls: null }
      allUrls = ...
      okUrls = await serviceCheck.check(allUrls, proxy, timeoutMs)
      return { delay, okUrls }
    })
  catch (err):
    if (!(err instanceof XraySessionError) || attempt === 2) throw err
    await sleep(XRAY_RETRY_DELAY_MS)
    continue
  if (session === null) throw new XraySessionError('xray session unavailable')
  break
```
`session !== null` → persist verdict as today. `session === null` after all
attempts → catch in `scanProfiles` (already logs and pushes error) OR handle
locally by keeping last known state; choose local handling to avoid counting
an infra failure as profile failure:
- log `warn` with `profile.id`;
- `profile.lastScannedAt = new Date()`;
- `await profilesRepository.save(profile)`;
- return `{ profileId, latency: null, reachable: profile.lastReachable ?? null,
  resolvedIp: null, sessionError: true }`.
No writes to `lastLatencyMs`, `lastReachable`, `serviceIds`,
`servicesCheckedAt`, `anycastWindow` on exhaustion.

**Tests to add first** in `scanner.service.spec.ts`:
1. `withProxy` callback throws `XraySessionError` on attempts 1-2, succeeds on
   3rd → `withProxy` called 3 times; profile gets `lastLatencyMs = 42`,
   `lastReachable = true`.
2. `serviceCheck.check` throws `XraySessionError` on attempt 1 → retry; second
   attempt returns valid URL set → serviceIds stored from second attempt,
   `check` called twice.
3. All 3 attempts throw `XraySessionError` → `withProxy` called 3 times;
   `profilesRepo.save` called once; saved `lastReachable`, `lastLatencyMs`,
   `serviceIds`, `servicesCheckedAt` equal original fixture; `lastScannedAt`
   updated.
4. Genuine `probeDelay` → `null` → no retry; `serviceCheck.check` not
   called; existing test already covers this (keep it green).
5. Genuine non-2xx from `serviceCheck.check` returning empty set → no retry;
   `serviceIds = []` persisted (existing behavior).

**Harness update (required):** in `harness()` set
`xrayDelay.probeDelay.mockImplementation(async () => { ... })` default OK,
and add helper `failProbeNTimes(n)` that makes `probeDelay` reject with
`new XraySessionError('core died')` for first n calls. Existing test
`continues with the next profile after one profile throws` uses
`h.xrayDelay.withProxy.mockRejectedValueOnce(new Error('probe crashed'))` —
a plain `Error`, not `XraySessionError`. It should:
- either be updated to use `XraySessionError` and expect 3 retries for p-1,
  or keep a separate assertion that unexpected errors still propagate to
  `scanProfiles` catch. Document choice in test name.
Because harness `withProxy` mock calls callback directly with no cleanup,
retry loop sees thrown errors correctly.

## Task 4 — docs + full verification
1. Update `PLAN.md` line ~67: add “core/session failures retry up to 3 times;
   exhaustion keeps last known state”.
2. Run `pnpm --filter backend test` (all specs) → capture output.
3. Report: changed files, test count, any remaining gaps (e.g. no retry delay
   configurability — out of scope by design).

## Done criteria
- Core death in `probeDelay` or during URL checks retried ≤3 times.
- No `lastReachable=false` or empty `serviceIds` written from a dead core.
- All backend Jest tests pass.
