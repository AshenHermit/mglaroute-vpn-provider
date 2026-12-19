# Scanner Controls Implementation Plan

Spec: `docs/superpowers/specs/2026-12-20-scanner-controls-design.md`

## File structure

Create:

- `backend/src/migrations/1766304000000-ScannerControls.ts` — production-safe settings columns and cursor.
- `backend/src/scanner/scan-abort.ts` — shared helper for abort reason/status + signal checks.

Modify backend:

- `backend/src/settings/settings.entity.ts` — add `scanTimeoutSeconds`, `maxProfilesPerScan`, `profileScanCursor`.
- `backend/src/settings/dto/update-settings.dto.ts` — expose editable timeout/limit fields.
- `backend/src/settings/settings.service.ts` — defaults for new fields.
- `backend/src/scanner/scanner.service.ts` — run lifecycle, heartbeat/progress, cancellation, timeout, profile slicing.
- `backend/src/scanner/scanner.controller.ts` — `POST /scanner/stop`; return `run()` result.
- `backend/src/scanner/cron.service.ts` — only mark cron tick when scan actually starts.
- `backend/src/scanner/xray-delay.service.ts` — optional `AbortSignal`, abort axios/spawn/wait loops.
- `backend/src/scanner/service-check.service.ts` — optional `AbortSignal`, abort HTTP probes.
- `backend/src/scanner/provider-scan.service.ts` — optional `AbortSignal`, abort scans.
- `backend/src/scanner/latency.service.ts` — optional `AbortSignal`, destroy socket.
- `backend/src/scanner/scanner.service.spec.ts` — lifecycle/status/limits tests.
- `backend/src/scanner/cron.service.spec.ts` — started=false test.
- `backend/src/scanner/xray-delay.service.spec.ts` — abort tests.
- `backend/src/scanner/service-check.service.spec.ts` — abort tests.
- `backend/src/scanner/provider-scan.service.spec.ts` — abort tests if needed.

Modify frontend:

- `frontend/src/pages/SettingsPage.tsx` — status display, Stop button, new settings fields.

Modify docs:

- `README.md`
- `PLAN.md`

## Task 1 — Settings persistence

Files:

- `backend/src/settings/settings.entity.ts`
- `backend/src/settings/dto/update-settings.dto.ts`
- `backend/src/settings/settings.service.ts`
- `backend/src/migrations/1766304000000-ScannerControls.ts`

Steps:

1. Add a failing settings DTO/entity default test if an existing settings spec exists; otherwise add direct unit coverage in `backend/src/settings/settings.service.spec.ts` for `SettingsService.onModuleInit()` defaults.
2. Add entity columns:
   - `scanTimeoutSeconds: number`, default `1800`.
   - `maxProfilesPerScan: number`, default `500`.
   - `profileScanCursor: string`, default `''`.
3. Add DTO fields:
   - `scanTimeoutSeconds`: `@IsInt()`, `@Min(60)`, `@Max(86400)`, optional.
   - `maxProfilesPerScan`: `@IsInt()`, `@Min(1)`, `@Max(10000)`, optional.
   - Do not expose `profileScanCursor`.
4. Add both defaults to `SettingsService.onModuleInit()`.
5. Add migration with `ADD COLUMN IF NOT EXISTS` for all three columns; down only drops these columns.
6. Run:
   ```bash
   pnpm --filter mglaroute-vpn-server-backend test -- --runTestsByPath src/settings/settings.service.spec.ts
   pnpm --filter mglaroute-vpn-server-backend build
   ```

## Task 2 — Abort-aware probe primitives

Files:

- `backend/src/scanner/scan-abort.ts`
- `backend/src/scanner/xray-delay.service.ts`
- `backend/src/scanner/service-check.service.ts`
- `backend/src/scanner/provider-scan.service.ts`
- `backend/src/scanner/latency.service.ts`
- matching `*.spec.ts`

Steps:

1. Add `scan-abort.ts`:
   - `export type ScanStopReason = 'stopped' | 'timeout' | 'failed';`
   - `export function isAbortError(error: unknown): boolean` for axios `CanceledError`, DOM `AbortError`, and custom scan abort.
   - `export function throwIfAborted(signal?: AbortSignal): void` throws a typed `ScanAbortError`.
2. Add optional `signal?: AbortSignal` as the last parameter to:
   - `LatencyService.measureLatency(host, port, timeoutMs, signal?)`.
   - `ServiceCheckService.checkServiceProfile(urls, proxy, timeoutMs, signal?)` and its internal URL probe.
   - `XrayDelayService.withProxy(profile, timeoutMs, callback, signal?)` and `probeDelay(profile, delayMs, proxy, signal?)`.
   - `ProviderScanService.scanAll(settings, concurrency, timeoutMs, signal?)`.
3. Behavior:
   - Subscription fetch axios call in `ScannerService` passes `signal`.
   - `LatencyService` destroys socket on abort and resolves `null`.
   - `XrayDelayService` passes `signal` to axios, child process kill, local HTTP proxy wait, and retry sleeps.
   - `ServiceCheckService` passes `signal` to axios and treats abort as a scan abort, not a service failure.
   - `ProviderScanService` checks signal in worker loop and passes it down to xray/service checks.
4. Write tests first in existing specs:
   - aborted latency resolves `null` and socket destroyed;
   - aborted service check rejects with abort error;
   - aborted xray `withProxy` kills child/aborts HTTP without invoking callback;
   - aborted provider scan returns early/no new pairs.
5. Run:
   ```bash
   pnpm --filter mglaroute-vpn-server-backend test -- --runTestsByPath src/scanner/latency.service.spec.ts src/scanner/service-check.service.spec.ts src/scanner/xray-delay.service.spec.ts src/scanner/provider-scan.service.spec.ts
   ```

## Task 3 — Scanner lifecycle, heartbeat, progress, timeout, limits

Files:

- `backend/src/scanner/scanner.service.ts`
- `backend/src/scanner/scanner.service.spec.ts`

Steps:

1. Extend internal state:
   - `running`, `stopping`, `abortController`, `startedAt`, `lastHeartbeatAt`, `progress`, `scanTimeoutSeconds`, `maxProfilesPerScan`, `profileScanCursor`.
2. Change `runScan(): Promise<{ started: boolean; reason?: 'already-running' | 'stopping' }>`:
   - Return `{ started: false, reason: ... }` when already running/stopping.
   - On start set `running=true`, `stopping=false`, `startedAt`, `lastHeartbeatAt`, initial progress and a timeout timer.
   - Start `settings.scanTimeoutSeconds` timer; abort with reason `timeout`.
   - Pass signal to subscription fetch, xray, service check, provider scan.
   - Check `throwIfAborted(signal)` at subscription/profile/provider boundaries.
   - Update heartbeat/progress after each profile and each provider pair.
   - In `finally`, clear timer, set `lastScanAt`, set `running=false`, `stopping=false`, set `startedAt=null`, leave `lastHeartbeatAt` for inspection.
3. `stopScan(): { stopping: boolean }`:
   - If not running, return `{ stopping: false }`.
   - Set `stopping=true`, call `abortController.abort()` with reason context `stopped`, return `{ stopping: true }`.
4. `getStatus()` returns design-doc shape; keep Date objects or serialize to ISO consistently with existing API.
5. Profile slicing:
   - Replace per-subscription `scanProfiles` with a run-level selection of enabled subscriptions' `present` profiles.
   - Need preserve subscription refresh behavior: refresh subscriptions first with signal, then load `present` profiles for enabled subscriptions.
   - Sort profiles by `id`; choose slice starting at `profileScanCursor`; after run set cursor to next id or `''` when wrapped.
   - Apply `maxProfilesPerScan`; if cursor id is gone, choose first id >= cursor.
   - Update `progress.profilesTotal` to selected count, `profilesScanned` as work completes, `profilesSkipped` when aborted.
6. Result status:
   - `completed` normal finish.
   - `stopped` when `stopScan()` caused abort.
   - `timeout` when scan timer caused abort.
   - `failed` on unhandled error; include `error` message.
7. Tests first in `scanner.service.spec.ts`:
   - `runScan` second call returns `{ started:false, reason:'already-running' }`.
   - `stopScan()` sets `stopping`, aborts, run ends with `status:'stopped'`.
   - fake timers or tiny setting prove `status:'timeout'`.
   - `getStatus()` exposes `startedAt`, `lastHeartbeatAt`, progress.
   - `maxProfilesPerScan=2` scans only 2 profiles and advances/wraps `profileScanCursor`.
8. Run:
   ```bash
   pnpm --filter mglaroute-vpn-server-backend test -- --runTestsByPath src/scanner/scanner.service.spec.ts
   ```

## Task 4 — Controller and cron guard

Files:

- `backend/src/scanner/scanner.controller.ts`
- `backend/src/scanner/cron.service.ts`
- `backend/src/scanner/cron.service.spec.ts`

Steps:

1. `ScannerController.run()`:
   - `const result = await this.scannerService.runScan();`
   - Return `{ started: result.started, reason: result.reason ?? null }`.
   - Do not fire-and-forget; `runScan()` starts work and returns immediately.
2. Add `POST /scanner/stop` returning `scannerService.stopScan()`; document 202/200 responses.
3. `CronService.handleCron()`:
   - `const result = await this.scannerService.runScan();`
   - If `!result.started`, log `Scan already running; cron tick skipped` and return without touching `lastScanAt`/`nextScanAt`.
4. Test first in `cron.service.spec.ts`:
   - when `runScan()` resolves `{started:false, reason:'already-running'}`, cron does not set `nextScanAt`.
   - existing started path still sets `nextScanAt`.
5. Run:
   ```bash
   pnpm --filter mglaroute-vpn-server-backend test -- --runTestsByPath src/scanner/cron.service.spec.ts
   pnpm --filter mglaroute-vpn-server-backend build
   ```

## Task 5 — Frontend scanner controls

Files:

- `frontend/src/pages/SettingsPage.tsx`

Steps:

1. Extend `ScannerStatus` and `ScanResult` types:
   - `stopping`, `startedAt`, `lastHeartbeatAt`, `progress`, `lastScanResult.status/error`.
   - settings fields `scanTimeoutSeconds`, `maxProfilesPerScan`.
2. Initialize form defaults `scanTimeoutSeconds: 1800`, `maxProfilesPerScan: 500`; include them in `fetchSettings()` and submit payload.
3. Status UI:
   - badge color: green `Running`, amber `Stopping`, gray `Idle`.
   - show `Started`, `Last heartbeat`, `Last Scan`, `Next Scheduled Scan`.
   - show progress line: phase, `profilesScanned/profilesTotal`, skipped, provider pairs, elapsed.
4. Buttons:
   - `Run Scan Now` disabled when `saving || scanning || status?.running || status?.stopping`.
   - new `Stop Scan` button enabled when `status?.running && !status?.stopping`; calls `POST /api/scanner/stop`, then `fetchStatus()`.
5. Poll status every 2s while `running || stopping`.
6. Add inputs:
   - `Scan Timeout (seconds)` min 60 max 86400.
   - `Max Profiles Per Scan` min 1 max 10000.
   - add notes to Settings Information.
7. Run:
   ```bash
   pnpm --filter mglaroute-vpn-server-frontend build
   ```

## Task 6 — Docs and full verification

Files:

- `README.md`
- `PLAN.md`

Steps:

1. README: document:
   - `POST /api/scanner/stop`;
   - status fields `stopping`, `startedAt`, `lastHeartbeatAt`, `progress`, `lastScanResult.status`;
   - `scanTimeoutSeconds`, `maxProfilesPerScan`, profile rotation.
2. PLAN: update scanner resilience bullet with stop/timeout/rotation behavior.
3. Full verification:
   ```bash
   pnpm --filter mglaroute-vpn-server-backend test
   pnpm --filter mglaroute-vpn-server-backend build
   pnpm --filter mglaroute-vpn-server-frontend build
   ```
4. Do not run migrations against production without explicit user instruction.

## Verification checklist

- [ ] Settings defaults and migration columns present.
- [ ] DTO rejects invalid timeout/limit values.
- [ ] Abort propagates through xray, service checks, provider scan, TCP latency.
- [ ] Status includes heartbeat/progress and explicit result status.
- [ ] Stop aborts active scan and blocks new work.
- [ ] Timeout aborts active scan and blocks new work.
- [ ] Cron tick skipped while scan running does not update cron timestamps.
- [ ] UI shows Running/Stopping, Started, heartbeat, progress and Stop button.
- [ ] Backend tests/build and frontend build pass.
- [ ] Docs updated.
