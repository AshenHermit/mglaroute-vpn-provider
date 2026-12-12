# Server checks deep-probe — Implementation Plan

Spec: `docs/superpowers/specs/2026-12-12-server-checks-deep-probe.md`
Branch: `feature/improve-server-checks-deep-probe`

Design decisions fixed in spec: median-of-requested-services feed sort; dedicated `profile_service_results` table; rich `testUrls` jsonb with legacy string decode.

## File structure

Created:
- `backend/src/online-services/service-test-url.ts` — `ServiceTestUrl` type, `decodeTestUrls`, `canonicalTestUrls`, `validateTestUrls` (pure, unit-tested).
- `backend/src/scanner/service-urls.ts` — `parseStatusCodes`, `resolveServiceUrls` (pure, unit-tested).
- `backend/src/scanner/profile-service-result.entity.ts` — `ProfileServiceResult` entity.
- `backend/src/common/postgres/legacy-test-urls-migration.ts` — idempotent `text[] -> jsonb` conversion, called in `dataSourceFactory` before `initialize()` when table exists.
- Specs: `service-test-url.spec.ts`, `service-urls.spec.ts` (extend service-check/scanner/feed/server-filter specs).

Modified:
- `online-service.entity.ts` (`testUrls` jsonb), `dto/create-online-service.dto.ts`, `online-services.service.ts` (seeds rich, decode-on-read in find paths handled by entity type + service normalization).
- `settings.entity.ts`, `dto/update-settings.dto.ts`, `settings.service.ts` (3 new fields).
- `service-check.service.ts` — new `checkServiceProfile(entries, proxy, timeoutMs)` + keep legacy `check(urls…)`? Scanner switches to per-service; delete old `check()` only after scanner migrated and its spec rewritten.
- `service-fingerprint.ts` — signature accepts resolved entries.
- `scanner.service.ts` + `scanner.module.ts` — sequential per-service loop, upsert results repo, `ScanHistory.error`.
- `query/server-filter.ts` — `applyServerSort(qb, sort, services?)` median subquery for latency sorts.
- `feed/feed.service.ts`, `query/query.service.ts` — pass services to sort; `serviceDelays` rows.
- `feed.module.ts` / `query.module.ts` — register `ProfileServiceResult` repo where needed.
- Frontend: `OnlineServicesPage.tsx`, `SettingsPage.tsx`, (`ServersPage.tsx` chip delay optional if trivial).
- Docs: `AGENTS.md`, `PLAN.md` (scanner/feed paragraphs).

## Tasks (TDD: spec-file first, watch fail, implement, watch pass)

### T1 — Rich test URL model + settings fields
1. `service-test-url.spec.ts`: legacy string decode → `{url, deepProbe:true}`; rich passthrough; bad entry dropped/empty; canonical drops `bodyBytes` when `!customBytes`, drops `successCodes` when `!customSuccessCodes`, clamps bytes `0..1048576`; validation rejects http/non-https-unparseable, empty list, `customBytes && bodyBytes==null`.
2. Implement `service-test-url.ts` minimally to pass.
3. Entity `testUrls: jsonb` default `'[]'`; seeds become `[{url:'https://www.youtube.com'}]` etc.
4. DTO: accept `(string | ServiceTestUrlInput)[]`; transform: strings → rich defaults; custom `@ValidateNested` for objects; `IsArray`, `@ArrayNotEmpty`. Keep swagger examples.
5. `OnlineServicesService.create/update`: normalize via `canonicalTestUrls(decodeTestUrls(dto.testUrls))`; throw `BadRequestException` on validation fail (also DTO-level where possible — one layer only, service is authoritative because legacy strings need pre-validation transform).
6. Settings: entity columns `serviceProbeDeepEnabled bool default true`, `serviceProbeBodyBytes int default 32768`, `serviceSuccessStatusCodes varchar default ''`; DTO `IsBoolean`, `IsInt @Min(0) @Max(1048576)`, `IsString`; service seed defaults.
7. Legacy migration: in `postgres-config.module.ts` dataSourceFactory, before initialize: connect raw pg if `online_services.testUrls` type is `text[]`/`character varying[]` → `ALTER TABLE online_services ALTER COLUMN "testUrls" TYPE jsonb USING (SELECT COALESCE(jsonb_agg(jsonb_build_object('url',u,'deepProbe',true)),'[]'::jsonb) FROM unnest("testUrls") u)`. Guard with information_schema check; no-op when table/jsonb absent. Keep in separate file + unit-test the SQL generation? (pure fn `legacyTestUrlsConversionSql(columnType)` returning string|null — test that.)
8. Run: `pnpm --filter mglaroute-vpn-server-backend test` (check actual package name) targeted specs.

### T2 — Deep-probe execution
1. `service-urls.spec.ts`: `parseStatusCodes('200, 204, abc, 99, 600, 200, 2xx') → [200,204]`; `'' → []`; resolution matrix (global off→0; per-URL off→0; custom→custom; default→global; clamp).
2. Rewrite `service-check.service.spec.ts` for `checkServiceProfile(resolvedUrls, proxy, timeoutMs)`:
   - status-only pass at bodyBytes 0 (mock axios stream);
   - exact bytes pass, short body → `body_too_short`, early-exit (stream destroy called / bytes-read counter stops at threshold);
   - custom codes accept/reject; empty codes any-2xx;
   - per-URL timeout during body stream → `timeout`;
   - empty list → `empty_urls`, reachable false, no requests;
   - first-failure-in-URL-order code wins; service latencyMs ≥ 0 number recorded on success and failure;
   - proxy session errors still throw `XraySessionError` (existing tests adapted).
   Mocking: `axios.get` with `responseType:'stream'` returning `Readable.from([...chunks])` + `status`, `headers`.
3. Implement `service-urls.ts` + `checkServiceProfile` (parallel URLs, sequential services is scanner's job). Stream counting: `for await (const chunk of res.data)`, accumulate `chunk.length`, `res.data.destroy()` when reached. AbortController signal also passed to axios; intentional destroy must not classify as session error — track local `intentionalAbort` flag, swallow its error.
4. Fingerprint: `computeServicesFingerprint(services, settings)` hashing resolved `(url|bodyBytes|codes.join(','))` per service id sorted; update its spec (order-insensitive, param changes differ).

### T3 — Result storage + scanner wiring
1. Entity `ProfileServiceResult`: composite PK via `@PrimaryColumn` ×2 (profileId, serviceProfileId), FK relations CASCADE both, `reachable bool default false`, `latencyMs int nullable`, `failureCode varchar nullable`, `message varchar nullable`, `checkedAt timestamptz`.
2. Scanner spec updates: mock `checkServiceProfile` per service; assert sequential calls, result repo upsert called with outcomes only when due+delay-ok; not-due/TCP → no upsert; session error → no upsert, old state kept; `serviceIds` from outcomes; `ScanHistory.error=failureCode` on failed fresh URLs (per-URL: derive from service outcome — if service failed, its first-failure code; keep simple: failed service's URLs get its failureCode, passed URLs null).
   Reachable-count for anycast from outcomes (`outcome.reachable`), expected = services with decoded non-empty entries.
3. Implement: in `withProxy` callback, `for (const svc of enabled) { outcome = await checkServiceProfile(resolve(decode(svc.testUrls), settings), proxy, timeoutMs) }`; collect outcomes; after session success: save profile, upsert result rows (`repository.upsert`? TypeORM `upsert` with conflictPaths — fallback `save(create(...))`).
4. Register entity in `scanner.module.ts` forFeature + constructor repo.

### T4 — Feed median sort + serviceDelays
1. `server-filter.spec.ts`: with services + latency_asc/desc, assert orderBy contains `percentile_cont(0.5)` subquery + NULLS LAST + tiebreakers; without services unchanged single-column. (QueryBuilder mock style per existing spec.)
2. Implement in `applyServerSort(qb, sort, services?)`: only latency sorts + services?.length → `qb.orderBy('(SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r."latencyMs") FROM profile_service_results r WHERE r."profileId" = profile.id AND r.reachable AND r."serviceProfileId" IN (:...svcIds))', dir, 'NULLS LAST')` + `addOrderBy lastLatencyMs (same dir? asc tiebreak always asc — spec: tiebreak ping asc for asc, desc for desc; use same direction)` + `addOrderBy profile.id ASC`. Param name unique (`svcMedianIds`).
3. Feed/Query services: after getMany, one `find({where:{profileId: In(ids)}})` → `Map<profileId, Record<serviceId, latencyMs|null>>`; row field `serviceDelays`. Register repo in both modules.
4. Feed spec: order respected (mock qb chain captures sort call args) + rows contain serviceDelays.

### T5 — Frontend
1. `OnlineServicesPage`: draft type mirrors `ServiceTestUrl`; helpers inline (make/convert/clamp like client `service-test-urls.ts`); per-URL rows with switches; submit sends rich objects (legacy decode on load: string entries → drafts).
2. `SettingsPage`: add switch/number/text fields bound to new settings keys.
3. `ServersPage` (optional, only if chip already renders names): append `· {ms}ms` when `serviceDelays?.[id] != null`.
4. Typecheck/build frontend.

### T6 — Docs + verification
1. `AGENTS.md`: testUrls jsonb rich shape, new table, settings fields, feed median sort rule; remove stale gap notes touched.
2. `PLAN.md`: scanner/feed sections if present.
3. `pnpm test` backend full green; backend `build`; frontend build/lint (`pnpm --filter … lint` if exists).
4. Manual smoke optional (needs DB/xray) — note untested live if environment unavailable.

Commits: one per task (T1..T6), conventional format.
