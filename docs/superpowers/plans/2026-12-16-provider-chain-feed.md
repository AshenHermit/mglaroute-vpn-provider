# Provider-Aware Feed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let feed clients request `/api/feed?provider=<id-or-slug>` and receive only target VPN servers proven reachable through a live proxy from that ASN/ISP pool, with per-provider latency, online services and anycast.

**Architecture:** Add an admin-managed `provider-proxies` module (providers, endpoint pools, GeoNode sync). Extend xray with a two-hop local-proxy -> provider endpoint -> target VPN chain. A background per-provider scanner stores results in dedicated tables; feed/servers join those results only when `provider` is supplied. Requests without `provider` keep current global/direct behavior.

**Tech Stack:** NestJS 10, TypeORM 0.3/PostgreSQL 16, Redis 7, React 18/Vite 5/Zustand 4, pinned xray `v26.11.9`, Jest + ts-jest.

**Spec:** `docs/superpowers/specs/2026-12-14-provider-chain-feed.md`

## Global Constraints

- First hop protocols: `socks5|http|https` from GeoNode plus manual `vless|vmess|trojan|ss` URIs. `socks4` excluded.
- Provider = ASN/ISP identity with a pool of endpoints; one provider = one ASN/ISP pool. No failover across providers inside one `provider=` request.
- Target failing through the selected provider is stored unreachable for that provider. No fallback to direct/stale/global results.
- No feed-time scanning. Provider results come from the background scanner on the same `intervalSeconds` schedule as normal scans.
- Per-provider depth: reachability + latency + online services + anycast. Global/direct results are never overwritten by provider scans.
- Feed returns ordinary target profile URIs; no client-side chain config changes.
- GeoNode list is a volatile cached hint: fetch only via scheduled/manual sync, never on feed request, `proxy: false`, no credentials reuse, redact endpoint addresses from logs.
- Admin API stays authenticated. `provider` param accepts id or slug; unknown, disabled or stale provider yields empty result, not an error and not direct data.
- Prod schema comes from reviewed TypeORM migrations under `backend/src/migrations/`; `DB_SYNCHRONIZE=false` in prod.
- Local xray local mixed inbound remains the only probe endpoint; no OS-proxy fallback.

## Review Focus

- Unknown/disabled provider param must never silently return global/direct servers — pinned in T8/T9 (`resolve` returns null; feed/service returns empty).
- Stale per-provider result must not masquerade as current availability — pinned in T8/T9 (`checkedAt >= now - providerResultExpirationSeconds`).
- Provider endpoint failure must rotate to another endpoint in the same pool; all candidates failing must store provider unreachable — pinned in T7.
- GeoNode sync must skip `socks4`, preserve manual endpoints and never re-enable operator-disabled endpoints — pinned in T4.
- `dialerProxy` chain must work with targets that already have `streamSettings` and with SS targets that have none — pinned in T5.

---

### Task 1: Settings for sync and provider freshness

**Files:**
- Modify: `backend/src/settings/settings.entity.ts`
- Modify: `backend/src/settings/dto/update-settings.dto.ts`
- Modify: `backend/src/settings/settings.service.ts`
- Test: `backend/src/settings/settings.dto.spec.ts`
- Test: `backend/src/settings/settings.service.spec.ts` (new)

**Interfaces:**
- Produces: `ScannerSettings.geonodeSyncIntervalSeconds: number` default `3600`, validated `@IsInt() @Min(60)`.
- Produces: `ScannerSettings.providerResultExpirationSeconds: number` default `900`, validated `@IsInt() @Min(60)`.
- Consumes: existing singleton `id='singleton'` pattern.

- [ ] **Step 1: Write failing DTO tests**

In `settings.dto.spec.ts` add tests asserting:
- `plainToInstance(UpdateSettingsDto, { geonodeSyncIntervalSeconds: 7200, providerResultExpirationSeconds: 1800 })` validates with `whitelist: true, forbidNonWhitelisted: true` → 0 errors.
- `plainToInstance(UpdateSettingsDto, { geonodeSyncIntervalSeconds: 59 })` → error on property `geonodeSyncIntervalSeconds`.
- `plainToInstance(UpdateSettingsDto, { providerResultExpirationSeconds: 0 })` → error on property `providerResultExpirationSeconds`.

- [ ] **Step 2: Run DTO tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/settings/settings.dto.spec.ts`
Expected: FAIL with validation errors for unknown keys.

- [ ] **Step 3: Add columns, DTO fields and defaults**

Add the two `@Column({ default: ... })` fields to `ScannerSettings`, the two optional validated fields to `UpdateSettingsDto`, and the same values to the default object in `SettingsService.onModuleInit`.

- [ ] **Step 4: Write failing service default test**

In new `settings.service.spec.ts`, mock `Repository<ScannerSettings>` with `findOne` returning `null`, `create` returning its argument, `save` jest.fn. Await `onModuleInit()` and assert `save` called with object containing `geonodeSyncIntervalSeconds: 3600` and `providerResultExpirationSeconds: 900`.

- [ ] **Step 5: Run tests to verify pass**

Run: `pnpm --dir backend test -- --runInBand src/settings/settings.dto.spec.ts src/settings/settings.service.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/settings/settings.entity.ts backend/src/settings/dto/update-settings.dto.ts backend/src/settings/settings.service.ts backend/src/settings/settings.dto.spec.ts backend/src/settings/settings.service.spec.ts
git commit -m "feat(settings): add provider sync and freshness settings"
```

### Task 2: Provider and per-provider result schema

**Files:**
- Create: `backend/src/provider-proxies/provider.entity.ts`
- Create: `backend/src/provider-proxies/provider-endpoint.entity.ts`
- Create: `backend/src/scanner/profile-provider-result.entity.ts`
- Create: `backend/src/scanner/profile-provider-service-result.entity.ts`
- Create: `backend/src/migrations/1765843200000-ProviderChainFeed.ts`
- Test: `backend/src/migrations/provider-chain-feed.spec.ts` (new)

**Interfaces:**
- `ProviderProxy`: `id: string`, `slug: string` (unique), `name: string`, `asn: string`, `isp: string`, `enabled: boolean`, `createdAt`, `updatedAt`. Table `provider_proxies`.
- `ProviderProxyEndpoint`: `id`, `providerId`, `protocol: 'socks5'|'http'|'https'|'vless'|'vmess'|'trojan'|'ss'`, `host: string`, `port: number`, `configUri: string | null`, `priority: number`, `enabled: boolean`, `lastCheckedAt: Date | null`, `lastCheckOk: boolean | null`, `healthLatencyMs: number | null`, `createdAt`, `updatedAt`. Table `provider_proxy_endpoints`. Unique `(providerId, protocol, host, port)`.
- `ProfileProviderResult`: PK `(profileId, providerId)`; `reachable: boolean`, `latencyMs: number | null`, `serviceIds: string[]`, `servicesCheckedAt: Date | null`, `servicesFingerprint: string | null`, `anycastWindow: boolean[]`, `anycastScore: number | null`, `anycastSamples: number`, `resolvedIp: string | null`, `failureCode: string | null`, `message: string | null`, `checkedAt: Date`. Table `profile_provider_results`.
- `ProfileProviderServiceResult`: PK `(profileId, providerId, serviceProfileId)`; `reachable`, `latencyMs`, `failureCode`, `message`, `checkedAt`. Table `profile_provider_service_results`.
- Migration class: `ProviderChainFeed1765843200000`, timestamp greater than `BaselineSchema1765500000000`.

- [ ] **Step 1: Write failing migration test**

New `provider-chain-feed.spec.ts` uses a mock `QueryRunner` recording SQL. Assert `up()` SQL contains:
- `CREATE TABLE IF NOT EXISTS provider_proxies`
- `CREATE TABLE IF NOT EXISTS provider_proxy_endpoints`
- `CREATE TABLE IF NOT EXISTS profile_provider_results`
- `CREATE TABLE IF NOT EXISTS profile_provider_service_results`
- `ADD COLUMN IF NOT EXISTS "geonodeSyncIntervalSeconds"` and `ADD COLUMN IF NOT EXISTS "providerResultExpirationSeconds"`
- Foreign keys from endpoints to `provider_proxies`, provider results to `profiles` and `provider_proxies`, provider service results to provider results and `online_services`.
Assert no `DROP TABLE` / `DELETE FROM` in `up()`.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/migrations/provider-chain-feed.spec.ts`
Expected: FAIL, migration file missing.

- [ ] **Step 3: Add entities and migration**

Create entities with TypeORM decorators matching the exact shapes above. Use `uuid` PKs with `@PrimaryGeneratedColumn('uuid')`, JSONB columns for `serviceIds`/`anycastWindow`, and `@UpdateDateColumn({ name: 'checkedAt' })` only where the interface says `checkedAt`. Write migration SQL with `IF NOT EXISTS` and `ON DELETE CASCADE`. `down()` drops only the new tables and two settings columns.

- [ ] **Step 4: Run migration test and build**

Run: `pnpm --dir backend test -- --runInBand src/migrations/provider-chain-feed.spec.ts`
Expected: PASS.

Run: `pnpm --dir backend build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/provider-proxies/provider.entity.ts backend/src/provider-proxies/provider-endpoint.entity.ts backend/src/scanner/profile-provider-result.entity.ts backend/src/scanner/profile-provider-service-result.entity.ts backend/src/migrations/1765843200000-ProviderChainFeed.ts backend/src/migrations/provider-chain-feed.spec.ts
git commit -m "feat(db): add provider chain tables and migration"
```

### Task 3: Provider CRUD module and endpoint validation

**Files:**
- Create: `backend/src/provider-proxies/dto/create-provider.dto.ts`
- Create: `backend/src/provider-proxies/dto/update-provider.dto.ts`
- Create: `backend/src/provider-proxies/dto/create-provider-endpoint.dto.ts`
- Create: `backend/src/provider-proxies/dto/update-provider-endpoint.dto.ts`
- Create: `backend/src/provider-proxies/providers.service.ts`
- Create: `backend/src/provider-proxies/providers.controller.ts`
- Create: `backend/src/provider-proxies/provider-proxies.module.ts`
- Create: `backend/src/provider-proxies/providers.service.spec.ts`
- Create: `backend/src/provider-proxies/provider-endpoint-validation.spec.ts`
- Modify: `backend/src/scanner/parser.service.ts`
- Modify: `backend/src/app.module.ts`

**Interfaces:**
- `ParserService.parseEndpointUri(uri: string): ParsedProfile | null` — public wrapper around existing private `parseLine`; returns `null` for non-v2ray URIs.
- `ProvidersService.resolve(idOrSlug: string): Promise<ProviderProxy | null>` — lookup by UUID then slug; returns `null` for missing or `enabled=false`.
- `ProvidersService.createEndpoint(providerId: string, dto: CreateProviderEndpointDto): Promise<ProviderProxyEndpoint>` — validates config.
- `ProvidersService.updateEndpoint(providerId: string, endpointId: string, dto: UpdateProviderEndpointDto): Promise<ProviderProxyEndpoint | null>`.
- `ProvidersService.list(enabledOnly?: boolean): Promise<ProviderProxy[]>`.
- REST: `GET|POST /api/providers`, `GET|PUT|DELETE /api/providers/:id`, `GET|POST /api/providers/:id/endpoints`, `PUT|DELETE /api/providers/:id/endpoints/:endpointId`.
- Provider slug rule: explicit slug wins; generated slug is `as<digits>` from normalized ASN; duplicate generated slug → `ConflictException`.
- ASN normalization: `8359` → `AS8359`; already prefixed value unchanged; non-`AS\d+` → `BadRequestException`.
- Endpoint validation: `vless|vmess|trojan|ss` require `configUri`, parse with `ParserService.parseEndpointUri`, and store host/port derived from parsed profile. `socks5|http|https` require host and port 1..65535 and reject `configUri`. `socks4` rejected.

- [ ] **Step 1: Write failing parser test**

In `provider-endpoint-validation.spec.ts`, assert:
- `new ParserService().parseEndpointUri('vless://uuid@example.com:443?encryption=none&security=tls#RU')` returns object with `protocol === 'vless'`, `address === 'example.com'`, `port === 443`.
- `parseEndpointUri('socks5://1.2.3.4:1080')` returns `null`.

- [ ] **Step 2: Write failing service validation tests**

In same spec, instantiate `ProvidersService` with mocked entity repositories and `ParserService`. Assert:
- `createEndpoint` with `{ protocol: 'ss', configUri: validSsUri }` stores parsed host/port and `configUri`.
- `createEndpoint` with `{ protocol: 'socks4', host: '1.2.3.4', port: 1080 }` rejects with `BadRequestException`.
- `createEndpoint` with `{ protocol: 'http', host: 'not a host', port: 70000 }` rejects.
- `create({ asn: '8359', isp: 'MTS' })` stores `asn: 'AS8359'`, `slug: 'as8359'`.

- [ ] **Step 3: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies/provider-endpoint-validation.spec.ts`
Expected: FAIL (method/module missing).

- [ ] **Step 4: Implement parser method, DTOs, service and controller**

Expose `parseEndpointUri`. Build DTOs with `class-validator` and `@ApiProperty`. Implement service using repository mocks-compatible calls (`findOne`, `create`, `save`, `remove`). Register `ProviderProxy`, `ProviderProxyEndpoint` in `TypeOrmModule.forFeature`. Provide `ParserService` locally in `ProviderProxiesModule` (stateless; avoids `ScannerModule` import cycle). Add module to `AppModule`.

- [ ] **Step 5: Run provider tests and build**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies`
Expected: PASS.

Run: `pnpm --dir backend build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/provider-proxies backend/src/scanner/parser.service.ts backend/src/app.module.ts
git commit -m "feat(providers): add provider and endpoint CRUD"
```

### Task 4: GeoNode sync and scheduler

**Files:**
- Create: `backend/src/provider-proxies/geonode-sync.service.ts`
- Create: `backend/src/provider-proxies/provider-sync.cron.ts`
- Create: `backend/src/provider-proxies/geonode-sync.service.spec.ts`
- Create: `backend/src/provider-proxies/provider-sync.cron.spec.ts`
- Modify: `backend/src/provider-proxies/providers.service.ts`
- Modify: `backend/src/provider-proxies/provider-proxies.module.ts`
- Modify: `backend/src/provider-proxies/providers.controller.ts`

**Interfaces:**
- Constant `GEONODE_URL = 'https://proxylist.geonode.com/api/proxy-list?country=RU&page=1&limit=500&sort_by=responseTime&sort_type=asc'`.
- `GeoNodeSyncService.syncAll(): Promise<{ providers: number; endpoints: number; skippedSocks4: number }>`.
- `GeoNodeSyncService.syncProvider(provider: ProviderProxy): Promise<{ endpoints: number; skippedSocks4: number }>`.
- Mapping: provider `asn = AS${row.asn}` (strip existing `AS`), `isp = row.isp || row.org || 'Unknown'`, `slug = as${digits}` unless provider exists. Endpoint `(host=row.ip, port=Number(row.port), protocol=row.protocols[0])`. Accept only `socks5|http|https`; skip rows whose protocols contain only `socks4` and count them.
- Health mapping: `lastCheckOk = Number(row.upTime) > 0 && Number(row.responseTime) > 0`; `healthLatencyMs = Number(row.responseTime) || null`; `lastCheckedAt = row.lastChecked ? new Date(row.lastChecked) : new Date()`.
- Upsert key: `(providerId, protocol, host, port)`. Never delete endpoints. Never overwrite `enabled=false` on existing endpoints. Manual endpoints (`configUri !== null`) are untouched.
- `POST /api/providers/sync` → `syncAll()`. `POST /api/providers/:id/refresh` → sync only that provider.
- Cron: `@Cron(CronExpression.EVERY_MINUTE)`, gated by `settings.geonodeSyncIntervalSeconds` default `3600`, with an in-flight boolean. Manual sync ignores the gate.

- [ ] **Step 1: Write failing sync mapping test**

In `geonode-sync.service.spec.ts`, mock axios `get` to return one row each for `socks5`, `http`, `https`, `socks4`, plus a duplicate protocol list `['socks5','http']`. Assert:
- Three accepted endpoints created/updated with correct protocol from first acceptable protocol in the row.
- One `socks4`-only row skipped and returned as `skippedSocks4: 1`.
- Provider for `AS8359` / ISP `MTS` created with slug `as8359`.
- Existing endpoint with `enabled=false` and same key remains `enabled=false` after sync.
- Existing endpoint with `configUri` set is not modified.

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies/geonode-sync.service.spec.ts`
Expected: FAIL (service missing).

- [ ] **Step 3: Implement sync service**

Use direct `axios.get(GEONODE_URL, { proxy: false, timeout: 10000 })`. Avoid logging `ip`/`port`/`configUri`; log counts only. Use repositories from `ProvidersService` (or inject them into sync service) and the same upsert rule.

- [ ] **Step 4: Write failing cron gate test**

In `provider-sync.cron.spec.ts`, mock settings `geonodeSyncIntervalSeconds: 3600`. Assert first `handleCron()` call invokes `syncAll()`, second immediate call does not. Set a mocked `Date.now()` 3600001ms later and assert third call invokes `syncAll()` again. Also assert a thrown sync error does not leave the in-flight flag set.

- [ ] **Step 5: Run tests to verify pass**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/provider-proxies
git commit -m "feat(providers): sync GeoNode proxy pools"
```

### Task 5: Xray two-hop chain support

**Files:**
- Create: `backend/src/provider-proxies/provider-outbound.builder.ts`
- Modify: `backend/src/scanner/xray-outbound.builder.ts`
- Modify: `backend/src/scanner/xray-delay.service.ts`
- Test: `backend/src/provider-proxies/provider-outbound.builder.spec.ts` (new)
- Modify: `backend/src/scanner/xray-outbound.builder.spec.ts`
- Modify: `backend/src/scanner/xray-delay.service.spec.ts`

**Interfaces:**
- `buildProviderOutbound(endpoint: ProviderProxyEndpoint): Record<string, any> | null` in `provider-outbound.builder.ts`.
  - `socks5` → `{ protocol: 'socks', tag: 'provider-out', settings: { servers: [{ address: endpoint.host, port: endpoint.port }] } }`.
  - `http`/`https` → `{ protocol: 'http', tag: 'provider-out', settings: { servers: [{ address: endpoint.host, port: endpoint.port }] }, streamSettings: endpoint.protocol === 'https' ? { security: 'tls' } : { security: 'none' } }`.
  - `vless|vmess|trojan|ss` → parse `endpoint.configUri` with `ParserService.parseEndpointUri`, then `buildXrayOutbound(parsed as Profile)`, set `tag: 'provider-out'`.
- `ChainProviderOutbound = { tag: 'provider-out'; outbound: Record<string, any> }`.
- `buildDelayConfig(profile: Profile, port: number, provider?: ChainProviderOutbound): Record<string, any>` — existing direct shape unchanged when `provider` omitted.
- With `provider`: target outbound is tagged `target`; existing `streamSettings` preserved and `streamSettings.sockopt = { dialerProxy: 'provider-out' }` added (create `streamSettings` when absent, e.g. SS); outbounds order `[target, provider.outbound, freedom/direct]`.
- `XrayDelayService.withProxy<T>(profile, timeoutMs, callback, providerEndpoint?: ProviderProxyEndpoint): Promise<T | null>` and `measureDelay(profile, timeoutMs, providerEndpoint?)`. If provider endpoint outbound is `null`, return `null` before spawning xray.

- [ ] **Step 1: Write failing provider outbound tests**

In `provider-outbound.builder.spec.ts`, assert exact output for socks5, http, https and that https has `streamSettings.security === 'tls'`. For `ss://...`, assert `protocol === 'shadowsocks'` and `tag === 'provider-out'`. For `configUri = null` on a manual protocol, assert `null`.

- [ ] **Step 2: Write failing chain config tests**

In `xray-outbound.builder.spec.ts`, add tests:
- Direct `buildDelayConfig(profile, 1080)` has no `sockopt` and outbounds `[target, direct]`.
- Chained with a VLESS target having `streamSettings.network = 'ws'` keeps `wsSettings` and adds `sockopt.dialerProxy === 'provider-out'`.
- Chained with an SS target (no `streamSettings`) still adds `streamSettings.sockopt.dialerProxy`.
- Chained config has provider outbound second with `tag: 'provider-out'`.

- [ ] **Step 3: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies/provider-outbound.builder.spec.ts src/scanner/xray-outbound.builder.spec.ts`
Expected: FAIL (new signatures/missing file).

- [ ] **Step 4: Implement builders and delay service overload**

Use a helper that shallow-clones the target outbound and merges `sockopt` into `streamSettings` without mutating the original profile-derived object. In `withProxy`, pass provider outbound into `buildDelayConfig` only when `providerEndpoint` supplied. Keep current retry/bind-error behavior.

- [ ] **Step 5: Add delay service test**

In `xray-delay.service.spec.ts`, mock `child_process.spawn`, `fs.writeFileSync`, and `waitForPort`, invoke `withProxy(profile, 5000, cb, providerEndpoint)`, and assert written config JSON contains `sockopt.dialerProxy === 'provider-out'` and second outbound tag `provider-out`. Also assert no spawn happens when `buildProviderOutbound` returns `null`.

- [ ] **Step 6: Run tests, xray script and build**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies/provider-outbound.builder.spec.ts src/scanner/xray-outbound.builder.spec.ts src/scanner/xray-delay.service.spec.ts`
Expected: PASS.

Run: `pnpm --dir backend test:xray`
Expected: PASS (script tests still green).

Run: `pnpm --dir backend build`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/provider-proxies/provider-outbound.builder.ts backend/src/provider-proxies/provider-outbound.builder.spec.ts backend/src/scanner/xray-outbound.builder.ts backend/src/scanner/xray-outbound.builder.spec.ts backend/src/scanner/xray-delay.service.ts backend/src/scanner/xray-delay.service.spec.ts
git commit -m "feat(xray): add provider chain outbound support"
```

### Task 6: Shared anycast scoring and IP resolution helpers

**Files:**
- Modify: `backend/src/scanner/anycast.service.ts`
- Modify: `backend/src/scanner/scanner.service.ts`
- Create: `backend/src/scanner/resolve-ip.ts`
- Modify: `backend/src/scanner/anycast.service.spec.ts`
- Modify: `backend/src/scanner/scanner.service.spec.ts`

**Interfaces:**
- `scoreAnycastWindow(window: boolean[], forced: boolean): number` — exported from `anycast.service.ts`; `forced` true → `1`; empty window → `0`; otherwise `Math.round((losses / window.length) * 100) / 100`.
- `resolveProfileIp(address: string): Promise<string | null>` — exported from `resolve-ip.ts`; current DNS logic moved verbatim from `ScannerService.resolveIp`.
- `AnycastService.applyScore` uses `scoreAnycastWindow`; no behavior change.

- [ ] **Step 1: Write failing helper tests**

In `anycast.service.spec.ts`, assert `scoreAnycastWindow([], false) === 0`, `scoreAnycastWindow([false, true], false) === 0.5`, `scoreAnycastWindow([false], true) === 1`. In `scanner.service.spec.ts` add a case that `resolveProfileIp('127.0.0.1')` resolves without DNS; mock `dns.promises.resolve4` to return `['8.8.8.8']` for a hostname.

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/scanner/anycast.service.spec.ts src/scanner/scanner.service.spec.ts`
Expected: FAIL (export missing).

- [ ] **Step 3: Extract helpers and refactor**

Add exported functions; replace `ScannerService.resolveIp` body with a call to `resolveProfileIp`; replace score computation in `AnycastService.applyScore` with `scoreAnycastWindow(window, forced)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `pnpm --dir backend test -- --runInBand src/scanner/anycast.service.spec.ts src/scanner/scanner.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/scanner/anycast.service.ts backend/src/scanner/anycast.service.spec.ts backend/src/scanner/resolve-ip.ts backend/src/scanner/scanner.service.ts backend/src/scanner/scanner.service.spec.ts
git commit -m "refactor(scanner): share anycast scoring and IP resolution"
```

### Task 7: Background per-provider scanner

**Files:**
- Create: `backend/src/provider-proxies/provider-endpoint-selector.ts`
- Create: `backend/src/provider-proxies/provider-fingerprint.ts`
- Create: `backend/src/scanner/provider-scan.service.ts`
- Create: `backend/src/provider-proxies/provider-endpoint-selector.spec.ts`
- Create: `backend/src/scanner/provider-scan.service.spec.ts`
- Modify: `backend/src/scanner/scanner.module.ts`
- Modify: `backend/src/scanner/scanner.service.ts`
- Modify: `backend/src/scanner/service-fingerprint.ts` only if needed to export base helper (no signature change)

**Interfaces:**
- `ProviderEndpointSelector.nextCandidates(providerId: string, endpoints: ProviderProxyEndpoint[], limit = 3): ProviderProxyEndpoint[]` — considers only `enabled=true && lastCheckOk !== false`, sorts by `priority ASC`, `healthLatencyMs ASC NULLS LAST`, `id ASC`, rotates by an in-memory per-provider cursor, returns up to `limit` distinct endpoints.
- `computeProviderFingerprint(baseFingerprint: string, provider: ProviderProxy, endpoint: ProviderProxyEndpoint): string` — sha256 of `baseFingerprint|provider.id|endpoint.id|endpoint.protocol|endpoint.host|endpoint.port|endpoint.configUri||`.
- `ProviderScanService.scanAll(settings: ScannerSettings, concurrency: number, timeoutMs: number): Promise<ProviderScanResult[]>`, where `ProviderScanResult = { profileId: string; providerId: string; reachable: boolean; latencyMs: number | null; failureCode: string | null; error?: boolean }`.
- Uses `XrayDelayService.withProxy(profile, timeoutMs, callback, endpoint)`, `ServiceCheckService.checkServiceProfile`, `resolveProfileIp`, `scoreAnycastWindow`, and `computeProviderFingerprint`.
- Providers queried: `enabled=true` with endpoints loaded. Profiles queried: `present=true` joined to subscriptions with `status='active' AND enabled=true`.
- Worker pool: `Math.max(1, concurrency)` workers over provider×profile pairs; same cap as global scan.
- Endpoint handling: on provider config failure or `XraySessionError`, mark that endpoint `lastCheckOk=false` + `lastCheckedAt=now`, try next candidate. On successful chain, mark endpoint `lastCheckOk=true` + `lastCheckedAt=now` (do not overwrite GeoNode `healthLatencyMs`).
- Target failure (`probeDelay` returns `null` with no session error) → store `reachable=false`, `failureCode='target_unreachable'`; no endpoint rotation, no direct fallback, no service checks.
- All candidates failing → store `reachable=false`, `failureCode='provider_dial_failed'`; if no candidates → `provider_no_endpoints`.
- Service checks run only after target success, only when provider result fingerprint differs or `servicesCheckedAt` is older than `serviceCheckExpirationSeconds`; otherwise reuse stored provider service results. Store `serviceIds` and `profile_provider_service_results`.
- Per-provider anycast: update `anycastWindow` with same rules (reset on fingerprint change, cap 10, forced `anycast|auto` pattern → `1`); never write `profile.anycastScore/Window/Samples`.
- If xray binary unavailable, log warning and skip provider scanning (no results produced, provider feed stays empty).

- [ ] **Step 1: Write failing selector tests**

In `provider-endpoint-selector.spec.ts`, assert:
- Disabled endpoints and endpoints with `lastCheckOk=false` excluded.
- Ordering by `priority` then `healthLatencyMs` then `id`.
- Two consecutive calls for same provider return different first endpoints when pool has two equal-priority healthy endpoints.
- `limit` caps list at 3.

- [ ] **Step 2: Write failing fingerprint test**

In `provider-scan.service.spec.ts`, assert changing `endpoint.configUri` changes `computeProviderFingerprint` output, and unrelated service fingerprint changes also change it.

- [ ] **Step 3: Write failing scanner flow tests**

In same spec, mock repositories, `XrayDelayService.withProxy`, `ServiceCheckService.checkServiceProfile`, `SettingsService`, `GeoNodeSyncService` not needed. Assert:
- First candidate throws `XraySessionError`, second succeeds → stored result `reachable=true`, first endpoint `lastCheckOk=false`, second `lastCheckOk=true`.
- All candidates throw `XraySessionError` → stored `reachable=false`, `failureCode='provider_dial_failed'`, no service check calls.
- Target `probeDelay` returns `null` → `failureCode='target_unreachable'`, no service check calls, endpoint not marked unhealthy.
- Service check outcome with one reachable service stores `serviceIds=['svc-1']` in `profile_provider_results` and a row in `profile_provider_service_results`.
- Provider scan never calls `profilesRepository.save` with global result fields.

- [ ] **Step 4: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/provider-proxies/provider-endpoint-selector.spec.ts src/scanner/provider-scan.service.spec.ts`
Expected: FAIL (services missing).

- [ ] **Step 5: Implement selector, fingerprint and provider scanner**

Implement exact interfaces above. Use TypeORM `save`/`upsert` compatible calls. Keep logs free of endpoint addresses and config URIs.

- [ ] **Step 6: Integrate into scanner run**

Modify `ScannerService` constructor to inject `ProviderScanService`. After subscription scans in `runScan()`, call `providerScanService.scanAll(settings, concurrency, timeoutMs)` inside the existing `try`, append returned results with `providerId` to `results`, and include them in `lastScanResult` counts/details. Update `scanner.service.spec.ts` expectations accordingly.

- [ ] **Step 7: Run full backend tests and build**

Run: `pnpm --dir backend test -- --runInBand`
Expected: PASS.

Run: `pnpm --dir backend build`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add backend/src/provider-proxies/provider-endpoint-selector.ts backend/src/provider-proxies/provider-endpoint-selector.spec.ts backend/src/provider-proxies/provider-fingerprint.ts backend/src/scanner/provider-scan.service.ts backend/src/scanner/provider-scan.service.spec.ts backend/src/scanner/scanner.module.ts backend/src/scanner/scanner.service.ts backend/src/scanner/scanner.service.spec.ts
git commit -m "feat(scanner): scan targets through provider chains"
```

### Task 8: Provider-aware DTOs and shared filters

**Files:**
- Modify: `backend/src/feed/dto/feed-query.dto.ts`
- Modify: `backend/src/query/query.dto.ts`
- Modify: `backend/src/query/server-filter.ts`
- Modify: `backend/src/feed/dto/feed-query.dto.spec.ts`
- Modify: `backend/src/query/query.dto.spec.ts`
- Modify: `backend/src/query/server-filter.spec.ts`

**Interfaces:**
- `FeedQueryDto.provider?: string`, `QueryServersDto.provider?: string` — `@IsOptional() @IsString()`; id or slug resolved in services (T9).
- `ProviderFilterContext = { id: string; freshSince: Date }`.
- `applyServerFilters(qb, filters, threshold, provider?: ProviderFilterContext): void`.
- `applyServerSort(qb, sort, services, provider?: { id: string }): void`.
- `providerServiceDelaysByProfile(repo: Repository<ProfileProviderServiceResult>, profileIds: string[], providerId: string): Promise<Map<string, Record<string, number | null>>>`.
- With provider: join `profile_provider_results` alias `providerResult` on profile+provider; require `providerResult.reachable = true` and `providerResult.checkedAt >= :providerFreshSince`; use provider columns for `reachable`, `services`, `anycast`, service median sort and latency sort. Without provider: existing global SQL unchanged.
- Services filter with provider uses `providerResult.serviceIds @> :serviceIds::jsonb`; anycast filter uses `providerResult.anycastScore`; latency sorts use `providerResult.latencyMs`.

- [ ] **Step 1: Write failing DTO tests**

In feed and query DTO specs, assert `provider: 'as8359'` validates, and `provider: 123` fails `@IsString()` after class-transformer conversion.

- [ ] **Step 2: Write failing filter/sort tests**

In `server-filter.spec.ts`, use a stub query builder that records `andWhere`, `innerJoin`, `setParameter`, `orderBy`, `addSelect`. Assert:
- Without provider, SQL is unchanged (no `providerResult` alias).
- With provider, `innerJoin` includes `providerResult`, `reachable=true`, and `checkedAt >= providerFreshSince`.
- With `services=['svc-1']`, services filter targets `providerResult.serviceIds`.
- With `anycast=true`, filter targets `providerResult.anycastScore >= threshold`.
- With latency sort + services, median subquery reads `profile_provider_service_results`.

- [ ] **Step 3: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/feed/dto/feed-query.dto.spec.ts src/query/query.dto.spec.ts src/query/server-filter.spec.ts`
Expected: FAIL (new parameter/signatures missing).

- [ ] **Step 4: Implement DTO fields and provider-aware helpers**

Keep direct path byte-for-byte equivalent. Add provider branch after `profile.present = true`. Use a fixed join alias `providerResult` and fixed parameters `providerId`, `providerFreshSince`. Do not add fallback to global columns.

- [ ] **Step 5: Run tests to verify pass**

Run: `pnpm --dir backend test -- --runInBand src/feed/dto/feed-query.dto.spec.ts src/query/query.dto.spec.ts src/query/server-filter.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/feed/dto/feed-query.dto.ts backend/src/feed/dto/feed-query.dto.spec.ts backend/src/query/query.dto.ts backend/src/query/query.dto.spec.ts backend/src/query/server-filter.ts backend/src/query/server-filter.spec.ts
git commit -m "feat(api): add provider filter to feed and servers"
```

### Task 9: Feed and servers return per-provider values

**Files:**
- Modify: `backend/src/feed/feed.module.ts`
- Modify: `backend/src/feed/feed.service.ts`
- Modify: `backend/src/feed/feed.controller.ts`
- Modify: `backend/src/query/query.module.ts`
- Modify: `backend/src/query/query.service.ts`
- Modify: `backend/src/query/query.controller.ts`
- Modify: `backend/src/feed/feed.service.spec.ts`
- Modify: `backend/src/query/query.service.spec.ts`
- Modify: `backend/src/feed/feed.controller.spec.ts`

**Interfaces:**
- `FeedService.generate(dto)` and `QueryService.queryServers(dto)` call `ProvidersService.resolve(dto.provider)` if `dto.provider` supplied; `null`/disabled → empty response (`body: ''` for subscription feed, `count: 0, servers: []` for JSON, `total: 0` for servers).
- Freshness cutoff: `new Date(Date.now() - providerResultExpirationSeconds * 1000)` from settings; pass as `ProviderFilterContext.freshSince`.
- JSON feed/servers rows with provider include: `provider: { id, slug, name, asn, isp }`, `latencyMs`, `reachable`, `services`, `serviceDelays`, `anycastConfidence`, `anycastSamples`, `servicesCheckedAt`, `lastScannedAt`, `resolvedIp`. Values come from `profile_provider_results` and `profile_provider_service_results`; link still from `buildProfileLink(profile)`.
- Requests without `provider` keep current field names/values and raw subscription body.
- Swagger `@ApiQuery({ name: 'provider', required: false, type: String, description: 'Provider id or slug' })` on feed and servers endpoints.

- [ ] **Step 1: Write failing feed tests**

In `feed.service.spec.ts`, mock `ProvidersService.resolve`. Assert:
- `resolve('unknown')` → JSON body has `count: 0, servers: []`; subscription body is `''`; no profile query executed.
- `resolve('as8359')` returns provider; generated JSON row has provider object and per-provider `latencyMs`, `services`, `serviceDelays`, `anycastConfidence`, `anycastSamples`, `lastScannedAt`; global profile values are not used.
- Stale provider result (`checkedAt` older than cutoff) is excluded.

- [ ] **Step 2: Write failing query tests**

In `query.service.spec.ts`, assert:
- Unknown provider → `{ servers: [], total: 0, page, limit }`.
- Provider result exposes `provider` object and per-provider fields.
- No-provider response shape unchanged from current tests.

- [ ] **Step 3: Run tests to verify failure**

Run: `pnpm --dir backend test -- --runInBand src/feed/feed.service.spec.ts src/query/query.service.spec.ts src/feed/feed.controller.spec.ts`
Expected: FAIL (provider service not injected).

- [ ] **Step 4: Wire modules and implement provider branches**

Inject `ProvidersService` and the two new result repositories into feed/query services. Use `providerServiceDelaysByProfile` for provider branch and existing `serviceDelaysByProfile` for global branch. Resolve provider before building query. Add Swagger query param.

- [ ] **Step 5: Run tests and build**

Run: `pnpm --dir backend test -- --runInBand src/feed src/query`
Expected: PASS.

Run: `pnpm --dir backend build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/src/feed backend/src/query
git commit -m "feat(feed): expose per-provider feed and server results"
```

### Task 10: Admin providers page

**Files:**
- Create: `frontend/src/pages/ProvidersPage.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/components/layout/Layout.tsx`
- Add frontend tests if a test runner exists; otherwise use build + manual smoke note

**Interfaces:**
- Uses `api` from `frontend/src/lib/api.ts` (envelope already unwrapped).
- Routes: `GET /api/providers`, `POST /api/providers`, `PUT /api/providers/:id`, `DELETE /api/providers/:id`, `GET/POST /api/providers/:id/endpoints`, `PUT/DELETE /api/providers/:id/endpoints/:endpointId`, `POST /api/providers/sync`, `POST /api/providers/:id/refresh`.
- UI: provider table with `slug`, `name`, `asn`, `isp`, `enabled`, endpoint count; create/edit dialog; delete; sync and per-provider refresh buttons with result counts; endpoint table with protocol, host:port, priority, enabled, lastCheckOk, healthLatencyMs; add/edit/delete endpoint dialog with `configUri` field for manual protocols.

- [ ] **Step 1: Add failing build check by creating route stub**

Create `ProvidersPage.tsx` exporting `ProvidersPage`, add route path `providers` and nav item label `Providers` with `Globe`/`Network` icon. Build should fail until page exists.

- [ ] **Step 2: Run build to verify current failure**

Run: `pnpm --dir frontend build`
Expected: FAIL (missing imports/page).

- [ ] **Step 3: Implement page following `OnlineServicesPage.tsx` pattern**

Use existing `Card`, `Table`, `Dialog`, `Input`, `Label`, `Button`, `Alert`, `Badge`. Show `getErrorMessage` errors. Add loading state. Never render raw `configUri` in logs; input field may show it to authenticated admins.

- [ ] **Step 4: Run build**

Run: `pnpm --dir frontend build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/ProvidersPage.tsx frontend/src/App.tsx frontend/src/components/layout/Layout.tsx
git commit -m "feat(ui): add provider management page"
```

### Task 11: Provider selectors in feed builder and server list

**Files:**
- Modify: `frontend/src/components/FeedLinkPanel.tsx`
- Modify: `frontend/src/pages/ServersPage.tsx`

**Interfaces:**
- `FeedForm.provider: string` (`''` = no provider filter).
- Feed link query includes `provider=<slug-or-id>` only when non-empty.
- Provider options fetched once via `GET /api/providers` (authenticated admin), label `${name} (${asn}, ${slug})`, value `slug || id`.
- `ServersPage` keeps `provider` in filter state, sends `provider` with `GET /api/servers`, and shows `Provider` column with provider name/asn when selected plus provider-specific latency/reachable/anycast from response.

- [ ] **Step 1: Add provider state and fetch to feed panel**

Extend `FeedForm`, `INITIAL_FORM`, `buildLink` query serialization and add a `Select` with `Any` option. Assert via a small unit test if frontend tests exist; otherwise use TypeScript build + manual check in Step 4.

- [ ] **Step 2: Add provider filter to servers page**

Add provider select near existing filters, include it in `api.get('/servers', { params })`, update `Server` interface with optional `provider`, render provider-specific values when present.

- [ ] **Step 3: Run frontend build**

Run: `pnpm --dir frontend build`
Expected: PASS.

- [ ] **Step 4: Manual smoke**

Run backend + frontend locally. In admin panel: create provider, confirm GeoNode sync populates endpoints, select provider in feed builder and server list. Confirm link contains `provider=<slug>` and unfiltered link does not.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/FeedLinkPanel.tsx frontend/src/pages/ServersPage.tsx
git commit -m "feat(ui): select provider in feed and server filters"
```

### Task 12: Docs and final verification

**Files:**
- Modify: `AGENTS.md`
- Modify: `PLAN.md`
- Modify: `README.md`
- Modify: `DEPLOY.md` if migration instructions need update

**Interfaces:**
- Document: new tables, provider param semantics, unknown/disabled/stale result behavior, settings defaults (`geonodeSyncIntervalSeconds=3600`, `providerResultExpirationSeconds=900`), GeoNode sync endpoint/cron, no CLIENT chain change, no direct fallback.
- Migration instructions: `pnpm --dir backend migration:generate` and prod one-shot `migrate` service; `DB_SYNCHRONIZE=false` in prod.

- [ ] **Step 1: Update docs**

Add provider sections to API/data/settings; update known gaps only where this feature changes behavior. Keep URLs and env vars exact.

- [ ] **Step 2: Full verification**

Run: `pnpm --dir backend test -- --runInBand`
Expected: PASS.

Run: `pnpm --dir backend build`
Expected: PASS.

Run: `pnpm --dir frontend build`
Expected: PASS.

Run migration against a disposable dev Postgres (never production):
`pnpm --dir backend migrate`
Expected: migration applied successfully; second run reports no pending migrations.

- [ ] **Step 3: Live xray smoke (required before declaring chain feature production-ready)**

With pinned `v26.11.9`, create a provider with one healthy RU proxy endpoint, trigger `POST /api/providers/:id/refresh`, run `POST /api/scanner/run`, request `/api/feed?format=json&provider=<slug>`. Confirm:
- provider JSON rows only; target URIs unchanged in subscription format;
- per-provider latency/services/anycast populated;
- killing the first endpoint and rerunning scanner uses another endpoint in the same pool;
- provider hop failure yields empty provider feed and does not change global feed.

- [ ] **Step 4: Commit docs**

```bash
git add AGENTS.md PLAN.md README.md DEPLOY.md
git commit -m "docs: document provider-aware feed"
```
