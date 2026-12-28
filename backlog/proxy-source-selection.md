## Backlog Ready Spec

### Verdict
READY

### Source
Brief: «а можно отключить proxylist.geonode ?» → «да давай сделаем выбор источников и их настройки»
Related issues: none (GitHub repo has no open issues; PR #5 added spys.one).
Related code:
- `backend/src/settings/settings.entity.ts`, `backend/src/settings/dto/update-settings.dto.ts`, `backend/src/settings/settings.service.ts`
- `backend/src/migrations/1766500000000-SpysOneSettings.ts` (already in PR #5; must NOT be edited if already applied)
- `backend/src/provider-proxies/provider-sync.cron.ts`, `backend/src/provider-proxies/providers.service.ts`
- `backend/src/provider-proxies/geonode-sync.service.ts`, `backend/src/provider-proxies/spys-one-sync.service.ts`
- `backend/src/provider-proxies/provider-sync.cron.spec.ts`, `backend/src/provider-proxies/providers.service.spec.ts`, `backend/src/settings/settings.dto.spec.ts`
- `frontend/src/pages/SettingsPage.tsx`
- `docs/SETTINGS.md`, `AGENTS.md`, `PLAN.md`

### User Outcome
Operator can select which automatic proxy-list sources feed the provider endpoint pool, turn GeoNode off entirely, and configure each source's toggle independently. Existing manually added providers/endpoints keep working when all automatic sources are disabled.

### Problem
GeoNode (`https://proxylist.geonode.com/...`) is called unconditionally in the cron, `POST /api/providers/sync`, and `POST /api/providers/:id/refresh`. `spysOneEnabled` only gates spys.one. There is no way to run spys.one alone or to run only manual endpoints. Additionally, GeoNode's country is hardcoded to `country=RU` and limit to `limit=500` in `GEONODE_URL`.

### Scope
In:
- Add `geonodeEnabled` boolean setting (default `true`) gating GeoNode in cron, `syncAll`, and `syncProvider`. Keep `spysOneEnabled` (default `false`) as the spys.one gate.
- Add GeoNode settings `geonodeCountries` (default `'RU'`, comma-separated uppercase ISO-2 codes, empty = all countries) and `geonodeLimit` (default `500`, integer `1..500`, matching GeoNode API max page size). Build the GeoNode URL from these settings for each country; skip `country=` param when `geonodeCountries` is empty.
- Add new idempotent migration with a timestamp strictly after `1766500000000` (e.g. `1766800000000-ProxySourceSelection.ts`) adding only the new columns: `geonodeEnabled`, `geonodeCountries`, `geonodeLimit`. `down()` drops only those three.
- Rename cron-interval setting display label from «Provider sync interval» to a source-agnostic label; keep column name `geonodeSyncIntervalSeconds` unchanged for API compatibility.
- Settings UI (`frontend/src/pages/SettingsPage.tsx`): separate toggle + fields for GeoNode (`geonodeEnabled`, `geonodeCountries`, `geonodeLimit`) and existing spys.one section (`spysOneEnabled`, `spysOneCountries`, `spysOneXpp`); update the Settings Information help text.
- Sync response semantics: disabled sources are skipped (zero counts); enabled sources still isolate errors from each other. When all sources are disabled, cron does not call any sync service (but may update `lastSyncAt` to avoid repeated work).
- Docs: `docs/SETTINGS.md`, `AGENTS.md`, `PLAN.md`.

Out:
- Deleting existing GeoNode-created providers/endpoints when `geonodeEnabled` is turned off (they remain but stop being updated).
- Adding third-party proxy sources beyond GeoNode and spys.one.
- Changing `providerResultExpirationSeconds`, `spysOneXpp`, ORG alias mapping, or provider-chain scan semantics.
- Changing the DB column name `geonodeSyncIntervalSeconds` or any existing migration's SQL.

### Proposed Implementation Direction
Likely files/modules:
- `backend/src/settings/settings.entity.ts`: add `geonodeEnabled` (`boolean default true`), `geonodeCountries` (`varchar default 'RU'`), `geonodeLimit` (`integer default 500`).
- `backend/src/settings/dto/update-settings.dto.ts`: `@IsBoolean`, `@Matches(/^([A-Z]{2}(,[A-Z]{2})*)?$/)` for `geonodeCountries`, `@IsInt @Min(1) @Max(500)` for `geonodeLimit`.
- `backend/src/settings/settings.service.ts`: defaults `true`, `'RU'`, `500`.
- `backend/src/migrations/1766800000000-ProxySourceSelection.ts` + `.spec.ts`.
- `backend/src/provider-proxies/geonode-sync.service.ts`: inject `SettingsService`; build URLs from `geonodeCountries` and `geonodeLimit` instead of static `GEONODE_URL` (keep `GEONODE_URL` exported as the default URL for compatibility/tests); accept bare array or `{ data: [...] }` per country; dedup rows across countries via existing endpoint dedup logic.
- `backend/src/provider-proxies/provider-sync.cron.ts`: `if (settings?.geonodeEnabled !== false) await geoNodeSync.syncAll()` inside its own try/catch; leave spys.one gate as `settings?.spysOneEnabled`.
- `backend/src/provider-proxies/providers.service.ts`: same two gate checks around `geoNodeSyncService.syncAll()`/`syncProvider()` and `spysOneSyncService.syncAll()`/`syncProvider()`. Inject `SettingsService`.
- `frontend/src/pages/SettingsPage.tsx`: add fields + `SettingsForm`/`ScannerSettings`/defaults/`fetchSettings`/help text.
- Specs: extend `settings.dto.spec.ts`, `provider-sync.cron.spec.ts`, `providers.service.spec.ts`; add `geonode-sync.service.spec.ts` tests for URL construction and multi-country fetch.

Implementation notes:
- `GEONODE_URL` currently hardcodes `country=RU&page=1&limit=500&sort_by=responseTime&sort_type=asc`. Preserve `sort_by`/`sort_type` and `page=1`. For multiple countries, fetch each country with `proxy: false, timeout: 10000` and concatenate rows; catch per-country errors so one failure does not abort others (mirrors `spys-one-sync.service.ts` `collectRows()`).
- When `geonodeCountries` is `''`, omit `country` so GeoNode returns all countries.
- Zero enabled sources: cron can still set `lastSyncAt` but must not call either sync service. Manual `POST /api/providers/sync` returns all-zero counters.
- Existing `providers.service.spec.ts` harness must inject a `SettingsService` mock with `getSettings()` returning `{ geonodeEnabled: true, spysOneEnabled: true, geonodeCountries: 'RU', geonodeLimit: 500 }` so existing tests stay green.
- Keep `spysOneEnabled` default `false` and `geonodeEnabled` default `true` to preserve current behavior out of the box.

Reuse existing code:
- Existing per-source error isolation pattern in `providers.service.ts` and `provider-sync.cron.ts`.
- Existing `collectRows()` country loop pattern in `spys-one-sync.service.ts`.
- Existing DTO validator regex for `spysOneCountries` can be shared via a constant.

### Acceptance Criteria
- [ ] `GET /api/settings` returns `geonodeEnabled: true`, `geonodeCountries: 'RU'`, `geonodeLimit: 500` on a fresh database.
- [ ] `PUT /api/settings` with `{ geonodeEnabled: false }` makes cron, `POST /api/providers/sync`, and `POST /api/providers/:id/refresh` skip GeoNode completely (no GeoNode HTTP request).
- [ ] `PUT /api/settings` with `{ geonodeEnabled: false, spysOneEnabled: true }` runs spys.one only; errors in one source never prevent the other from running.
- [ ] `PUT /api/settings` with `{ geonodeEnabled: true, geonodeCountries: 'RU,DE', geonodeLimit: 200 }` fetches GeoNode for RU and DE with `limit=200`, concatenating rows; default `geonodeCountries: ''` omits `country=`.
- [ ] `PUT /api/settings` rejects `geonodeLimit` outside `1..500`, non-integer `geonodeLimit`, and invalid `geonodeCountries` (e.g. `'ru,123'`); accepts `geonodeCountries: ''`.
- [ ] `PUT /api/settings` with both sources disabled results in zero sync calls and zero counters; previously created providers/endpoints remain untouched.
- [ ] Migration adds only the three new columns idempotently and `down()` drops only those three; existing migration `1766500000000-SpysOneSettings.ts` is unchanged.
- [ ] Settings page shows GeoNode and spys.one sections with independent toggles and their fields; settings help text and `docs/SETTINGS.md` describe them.

### Validation
Automated:
- `pnpm --dir backend exec jest --runInBand --silent` (all suites green, including new specs)
- `pnpm --dir backend build`
- `pnpm --dir frontend build`
Manual:
- On the running server, `PUT /api/settings` with `geonodeEnabled: false, spysOneEnabled: true`, then `POST /api/providers/sync` and confirm no GeoNode request in logs and spys.one endpoints added.
- Set `geonodeEnabled: true, geonodeCountries: 'RU,DE', geonodeLimit: 100`, run `POST /api/providers/sync`, confirm both countries' providers appear in `GET /api/providers`.

### Risks And Dependencies
- If migration `1766500000000-SpysOneSettings.ts` was already applied on the production DB, editing it would be a no-op; hence a separate later-timestamp migration is mandatory.
- Multi-country GeoNode requests increase outbound calls and sync duration; `geonodeSyncIntervalSeconds` (default 3600) bounds frequency.
- GeoNode API may enforce `limit` cap other than 500; DTO max 500 matches current production URL and will 400 anything larger.
- `geonodeSyncIntervalSeconds` name is misleading once GeoNode can be disabled, but renaming the DB column would break API compatibility; keep alias documented.

### Open Questions
- None. Implementation preserves current defaults and keeps DB column names stable.

### GitHub Issue Body
Allow disabling the GeoNode proxy list source and configuring GeoNode + spys.one sources independently in Settings.

Currently `proxylist.geonode.com` is fetched unconditionally in the provider sync cron and manual sync endpoints; `spysOneEnabled` only gates spys.one. Add `geonodeEnabled` (default true), `geonodeCountries` (default 'RU'), and `geonodeLimit` (default 500, 1..500), gating GeoNode in cron, `POST /api/providers/sync`, and `POST /api/providers/:id/refresh`, with a new idempotent migration, UI controls, specs, and docs. GeoNode URL is built per configured country; empty `geonodeCountries` omits `country=`. Existing providers/endpoints remain when disabled.
