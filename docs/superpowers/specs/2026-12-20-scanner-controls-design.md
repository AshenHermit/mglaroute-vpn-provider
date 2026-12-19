# Scanner Controls Design

Date: 2026-12-20  
Status: awaiting approval

## Problem

Production showed `Status: Running`, `Last Scan: Never`, `Next Scheduled Scan: Not scheduled`, and `Scanned: 0` while logs kept printing xray failures. Cause: one scan over 26k profiles stays active for a long time. `ScannerService.running` flips at scan start; `lastScanAt`, `nextScanAt`, and `lastScanResult` update only at scan end. Cron also marks a tick as done even when `runScan()` returns immediately because another scan is already running.

## Chosen approach

Full control:

1. Status heartbeat/progress.
2. Cron guard.
3. Manual Stop endpoint + UI button.
4. Scan timeout and per-run profile limit with rotation.

Rejected: minimal safe variant — no manual Stop, less useful during long runs.

## Backend

### `GET /api/scanner/status`

Extend payload without removing existing fields:

```ts
{
  running: boolean;
  stopping: boolean;
  startedAt: string | null;
  lastHeartbeatAt: string | null;
  lastScanAt: string | null;
  nextScanAt: string | null;
  progress: {
    phase: 'idle' | 'subscriptions' | 'profiles' | 'providers' | 'finishing';
    profilesScanned: number;
    profilesTotal: number;
    profilesSkipped: number;
    providerPairsScanned: number;
    providerPairsSkipped: number;
    elapsedMs: number | null;
  };
  lastScanResult: {
    status: 'completed' | 'stopped' | 'timeout' | 'failed';
    profilesScanned: number;
    succeeded: number;
    failed: number;
    providerPairsScanned: number;
    providerPairsSkipped: number;
    details: unknown[];
    error?: string;
  };
}
```

- `startedAt` and heartbeat set at scan start and after each profile/provider/subscription phase step.
- `lastScanAt` set when a run ends, including stopped/timeout/failed runs.
- `nextScanAt` set only for completed runs.
- `lastScanResult.status` keeps partial runs explicit; existing numeric fields stay compatible.

### `POST /api/scanner/stop`

- Protected by `JwtAuthGuard`, same as `/run`.
- Calls `ScannerService.stopScan()`.
- Sets `stopping=true`, aborts active run's `AbortController`, returns quickly.
- In-flight xray subprocesses and HTTP probes receive abort signal and are terminated; scan loop checks cancellation before starting new work.
- If no scan is active: `{ stopping: false }`.

### `runScan()` return value

Change from `Promise<void>` to `Promise<{ started: boolean; reason?: 'already-running' | 'stopping' }>`.

- `ScannerController.run()` returns `{ started, reason }`.
- `CronService.handleCron()` updates `lastScanAt`/`nextScanAt` only when `started === true`.
- If already running, log `Scan already running; cron tick skipped`.

### Cancellation and timeout plumbing

- `ScannerService` owns one `AbortController` per run.
- `settings.scanTimeoutSeconds` starts a timer that aborts with reason `timeout`.
- `stopScan()` aborts with reason `stopped`.
- Pass `AbortSignal` to:
  - subscription fetch axios request;
  - xray process spawn and `probeDelay` axios request;
  - service check HTTP probes;
  - provider scan HTTP probes and loop checks;
  - TCP latency probe socket.
- Abort is cooperative at profile/provider/subscription boundaries; no new work starts after abort.
- The run ends with `status='stopped'` or `status='timeout'` and partial result details.

### Settings and persistence

Add to `scanner_settings` via TypeORM entity + migration:

- `scanTimeoutSeconds` int, default `1800`, min 60, max 86400.
- `maxProfilesPerScan` int, default `500`, min 1, max 10000.
- `profileScanCursor` varchar, default `''` — internal rotation cursor, not editable in DTO/UI.

Migration must be idempotent and production-safe: `ADD COLUMN IF NOT EXISTS`.

Profile selection:

- Refresh enabled subscriptions as today.
- Select a global slice of profiles ordered by `id` using `profileScanCursor`.
- Scan at most `maxProfilesPerScan` profiles per run.
- Save next cursor after the run; wrap to the start when the end is reached.
- Provider scan still runs after selected profiles unless aborted.

`UpdateSettingsDto` gains `scanTimeoutSeconds` and `maxProfilesPerScan`; `SettingsService` defaults include both.

## Frontend

### `SettingsPage.tsx`

- ScannerStatus type extended with new fields.
- Show:
  - state badge: `Running`, `Stopping`, `Idle`;
  - `Started`, `Last heartbeat`, `Last scan`, `Next scheduled`;
  - progress line: `phase`, scanned/total, skipped, provider pairs;
  - `elapsedMs`.
- `Run Scan Now` disabled while `running || stopping`.
- New `Stop Scan` button enabled while `running && !stopping`.
- Settings form gains:
  - `Scan timeout (seconds)`;
  - `Max profiles per scan`.
- Keep existing field labels and layout style.

## Tests

Backend unit tests:

- `runScan()` returns `started:false` when already running.
- `CronService` does not update cron timestamps when `runScan()` was not started.
- `stopScan()` sets `stopping`, aborts signal, and run ends with `status='stopped'`.
- timeout aborts run and ends with `status='timeout'`.
- status exposes heartbeat/progress fields.
- profile slice honors `maxProfilesPerScan` and advances/wraps cursor.
- DTO accepts new settings fields and rejects out-of-range values.

Frontend build must pass.

## Docs

- `README.md`: document new scanner status fields, Stop endpoint, timeout/limit settings.
- `PLAN.md`: update scanner resilience bullet.
- `DEPLOY.md` only if env/deploy behavior changes; no new env vars planned.

## Risks

- Abort propagation touches several services; missing a signal path means Stop waits for that probe timeout.
- Moving profile selection to a global cursor changes scan order; acceptable and desired for fairness.
- Existing clients ignoring extra status fields remain compatible.
