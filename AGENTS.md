# mglaroute-vpn-server

Server-side VPN provider: NestJS API + React admin panel + background subscription scanner.

## Status
Active development. Substantial code exists. No `.git` repo yet (`.gitignore` only).
Spec: `PLAN.md`. Task-by-task plan: `docs/superpowers/plans/2026-11-23-mglaroute-vpn-server.md`.

## Stack
- pnpm workspace `pnpm@10.12.1`; packages `backend/`, `frontend/`. Root scripts: `pnpm dev` (both via `scripts/dev.mjs`), `pnpm backend:dev`, `pnpm frontend:dev`.
- Backend: NestJS 10, TS 5.3, TypeORM 0.3 + PostgreSQL 16, Redis 7 (ioredis 5), `@nestjs/schedule` 4, JWT/passport-jwt, bcrypt, axios, class-validator, Swagger. Node 20 in Docker.
- Frontend: Vite 5, React 18, react-router-dom 6, Zustand 4 (`persist` → localStorage `auth-storage`), Tailwind 3, local Radix/shadcn-style UI wrappers, axios, lucide-react. TS strict.
- Deploy: multi-stage `Dockerfile` (node:20-alpine builds; nginx:alpine serves `frontend/dist`), Caddy 2 host-based routing, TLS terminated by external Nginx Proxy Manager.

## Layout
`backend/src/`
- `auth/` — first-run gate, setup, login, `/me`, JWT strategy, user entity
- `subscriptions/` — subscription CRUD; `POST /:id/fetch` is partial (see gaps)
- `profiles/` — parsed server profiles; list, `/:id`, `/subscription/:subscriptionId`
- `online-services/` — named service profiles (test URLs) CRUD + `/enabled`
- `scanner/` — parser, xray delay + service check through the same proxy session, provider-chain scan, DNS resolve, anycast score, `ScanHistory`, cron
- `proxy-sources/` — standalone spys.one HTML parser + HTTP client (no NestJS/TypeORM in parser)
- `provider-proxies/` — provider + endpoint pool CRUD, GeoNode + spys.one sync/scheduling, endpoint selection, provider outbound builder
- `query/` — filtered/sorted/paginated server query + anycast endpoints; shared filter/sort helper `server-filter.ts`
- `feed/` — public server feed: raw subscription link rebuild, JSON/details provider filtering, `GET /api/feed`
- `settings/` — `scanner_settings` singleton (`id='singleton'`)
- `health/` — `GET /api/health`
- `common/` — postgres config/data-source, redis, http, guards (JWT / first-run / public), decorators, envelope interceptor + exception filter
- `main.ts` — global prefix `/api`, CORS from `FRONTEND_URL`, `ValidationPipe` (whitelist, forbidNonWhitelisted, implicit conversion), Swagger at `/api/docs`

`frontend/src/`
- `pages/` — Setup, Login, Dashboard, Subscriptions, OnlineServices, Providers, Servers, Settings, Anycast
- `components/ui/` — local shadcn-style Radix wrappers; `components/layout/` — Layout, ProtectedRoute/PublicRoute; `ErrorBoundary.tsx`
- `lib/api.ts` — axios client; Bearer token from Zustand store; unwraps envelope `data`; 401 → clear auth + `/login`
- `stores/auth.store.ts` — login/setup/first-run state, token + user persisted

## API (global prefix `/api`)
Every response wrapped `{ ok, code?, message?, data? }` (EnvelopeInterceptor + EnvelopeExceptionFilter). Frontend unwraps `data`; errors throw with envelope `code`.

Public: `GET /api/health`, `GET /api/auth/first-run`, `POST /api/auth/setup`, `POST /api/auth/login`, `GET /api/feed`. All else behind `JwtAuthGuard` (`Authorization: Bearer <token>`). Public feed returns a RAW body (no envelope) — `format=subscription` (default, `text/plain`) or `format=json`.

- `GET /api/auth/me`
- Subscriptions: `GET|POST /api/subscriptions`, `GET|PUT|DELETE /api/subscriptions/:id`, `POST /api/subscriptions/:id/fetch` (partial)
- Profiles: `GET /api/profiles`, `GET /api/profiles/:id`, `GET /api/profiles/subscription/:subscriptionId`
- Online services: `GET|POST /api/online-services`, `GET /api/online-services/enabled`, `GET|PUT|DELETE /api/online-services/:id`. `testUrls` is jsonb `ServiceTestUrl[]` (`url`, `deepProbe`, `customBytes`, `bodyBytes`, `customSuccessCodes`, `successCodes`); legacy string[] decoded on read, migrated to rich jsonb at boot when `DB_SYNCHRONIZE=true`. HTTPS-only, bodyBytes clamped `0..1048576`.
- Settings: `GET|PUT /api/settings` (includes `serviceProbeDeepEnabled` default true, `serviceProbeBodyBytes` default 32768, `serviceSuccessStatusCodes` default empty = any 2xx, `geonodeEnabled` default true, `geonodeCountries` default `'RU'`, `geonodeLimit` default 500 (1..500), `geonodeSyncIntervalSeconds` default 3600, `providerResultExpirationSeconds` default 900, `spysOneEnabled` default false, `spysOneCountries` default `'RU'`, `spysOneXpp` default 0)

Full settings reference: `docs/SETTINGS.md`.
- Scanner: `POST /api/scanner/run`, `GET /api/scanner/status` (`lastScanResult`: `profilesScanned` = direct profile scans, `providerPairsScanned`, `providerPairsSkipped`, `details`)
- Servers: `GET /api/servers` (`services[]` = all requested service IDs reachable, `anycast`, `limit`, `page`, `sort`, `search`, `protocol`, `reachable`, `provider` id-or-slug), `GET /api/servers/anycast`, `GET /api/servers/:id/anycast`. Rows carry `services: string[]` (reachable IDs, names stay editable in `online_services`) and `servicesCheckedAt`
- Public feed: `GET /api/feed` — `format=subscription|json`, `search`, `protocol`, `reachable`, `anycast`, `services` (comma list), `sort`, `limit` (1..1000, default 200), `provider` (id or slug). Only `present` profiles from subscriptions with `status=active AND enabled=true`; dedup raw links; JSON carries scan details plus newest `anycast_scores.resolvedIp`.
- Providers: `GET|POST /api/providers`, `GET|PUT|DELETE /api/providers/:id`, `GET|POST /api/providers/:id/endpoints`, `PUT|DELETE /api/providers/:id/endpoints/:endpointId`, `POST /api/providers/sync` (sync all GeoNode), `POST /api/providers/:id/refresh` (refresh one provider from GeoNode). `:id`/`:providerId` accept provider uuid or slug; duplicate endpoint (same protocol/host/port) → 409. Endpoint protocols: plain `socks5|http|https`; v2ray `vless|vmess|trojan|ss` via configUri; `socks4` excluded.
- Swagger UI: `/api/docs`

### Provider chain semantics

- `provider` param on `/api/feed`, `/api/servers` accepts provider **id or slug** (slug lookups never touch the uuid `id` column).
- Unknown or disabled provider → empty result: feed JSON `{generatedAt, count: 0, skipped: 0, servers: []}`, subscription body empty; servers `{servers: [], total: 0, page, limit}`. No error.
- Provider-scoped results require a fresh `profile_provider_results.reachable = true` row with `checkedAt >= now - providerResultExpirationSeconds` (default 900s). Stale rows are excluded; profiles without fresh provider results are omitted. No direct/global fallback: when `provider` is set, only provider-proven rows are returned; direct path is used only without `provider`.
- Provider **service** delays (`serviceDelays`, `sort=latency_asc|latency_desc` median) use the service-check window `serviceCheckExpirationSeconds` (default 3600s), not `providerResultExpirationSeconds`.
- Subscription format with `provider`: only provider-proven profiles listed; target URIs unchanged (links still rebuilt from parsed target servers).
- Frontend chain unchanged: no CLIENT chain change; backend-only.

### Provider scan resilience

- Provider scan budget: at most `PROVIDER_SCAN_MAX_PAIRS` (200) `(profile, provider)` pairs per run; leftovers rotate to the front of the next run. `lastScanResult.profilesScanned` counts direct profile scans only; provider pairs report `providerPairsScanned` / `providerPairsSkipped`.
- Chain rotation: a candidate that dials but yields no target sample (`delay === null`) is rotated past; `target_unreachable` is only the final verdict after all candidates fail. Local `XraySessionError` / null proxy session rotate without persisting endpoint failure.
- Endpoint health: `lastCheckOk=false` endpoints are excluded only for `UNHEALTHY_COOLDOWN_MS` (10 min) and then become eligible again; config-only failures (`buildProviderOutbound` null) persist as unhealthy.
- Duplicate `(providerId, protocol, host, port)` endpoint inserts/updates map Postgres `23505` to HTTP 409.

## Data / invariants
- Tables/entities: `users`, `subscriptions`, `profiles`, `online_services`, `profile_service_results`, `scanner_settings`, `scan_history`, `anycast_scores`, plus provider chain: `provider_proxies`, `provider_proxy_endpoints`, `profile_provider_results`, `profile_provider_service_results`.
- Provider chain tables: `provider_proxies` (unique `slug`, `name`, `asn`, `isp`, `enabled`); `provider_proxy_endpoints` (providerId, protocol, host, port, `configUri` nullable for v2ray protocols, `priority`, `enabled`, `lastCheckedAt`, `lastCheckOk`, `healthLatencyMs`); `profile_provider_results` PK `(profileId, providerId)` (reachable, latencyMs, serviceIds, servicesCheckedAt, servicesFingerprint, anycastWindow, anycastScore, anycastSamples, resolvedIp, failureCode, message, checkedAt); `profile_provider_service_results` PK `(profileId, providerId, serviceProfileId)`. Provider probe failures (`ProviderProbeError`, no target sample) mark `provider_proxy_endpoints.lastCheckOk=false` + `lastCheckedAt=now`; only local xray core failures (`XraySessionError` without `ProviderProbeError`) leave endpoint health untouched.
- Settings defaults: `geonodeSyncIntervalSeconds=3600` (min 60) gates proxy source sync (GeoNode + spys.one); `providerResultExpirationSeconds=900` (min 60) is the freshness cutoff for provider-scoped results; `geonodeEnabled=true`, `geonodeCountries='RU'`, `geonodeLimit=500` (1..500); `spysOneEnabled=false`, `spysOneCountries='RU'`, `spysOneXpp=0` (30 rows/country; 0..5 = 30..500).
- GeoNode sync: opt-in via `geonodeEnabled` (default true); URL built from `geonodeCountries` (one request per ISO-2 code, empty omits `country=`) and `geonodeLimit` (1..500, default 500). Cron ticks every minute but only syncs when `geonodeSyncIntervalSeconds` elapsed; manual sync `POST /api/providers/sync`, per-provider refresh `POST /api/providers/:id/refresh`. GeoNode API returns `{ data: [...] }`; sync also accepts a bare array. Health maps from `upTime`/`uptime`, `responseTime`, `lastChecked` (Unix seconds→ms or ISO). Socks4 excluded from GeoNode pool. Per-country errors are isolated.
- spys.one sync: opt-in via `spysOneEnabled`; runs alongside GeoNode under the same `geonodeSyncIntervalSeconds` gate and in the same manual sync/refresh endpoints. Standalone pure-TS parser in `backend/src/proxy-sources/spys-one/` unpacks the HTML XOR token script without `eval`, POSTs `xpp=<spysOneXpp>` (default 0 = 30 rows/country, 0..5 = 30..500) per uppercase 2-letter code in `spysOneCountries`, maps `SOCKS5`→socks5, `HTTP S`→https, `HTTP`→http (SOCKS4 unsupported), and derives health from uptime/latency/GMT+03 timestamp. ORG aliases map best-effort to existing ASN slugs (`MTS`→as8359, `Megafon`→as31133, `Beeline`→as3216, `Rostelecom`→as12389, `T2`→as47764, `Tattelecom`→as15976); unmatched ORG becomes `org-<normalized>` with `asn='UNKNOWN'`, `enabled=true`. Manual `configUri` endpoints are never overwritten; GeoNode and spys.one failures are isolated.
- Schema via TypeORM migrations (`backend/src/migrations/`: `1765500000000-BaselineSchema` idempotent upgrades pre-migration `synchronize` DBs; `1765843200000-ProviderChainFeed`; `1766500000000-SpysOneSettings`; `1766800000000-ProxySourceSelection` adds `geonodeEnabled`/`geonodeCountries`/`geonodeLimit`). Prod runs migrations through the one-shot `migrate` compose service from `scripts/deploy-remote.sh` before `up`. `DB_SYNCHRONIZE=true` remains a dev-only kill-switch in `postgres-config.module.ts`; prod requires `false`. New changes: `pnpm --dir backend migration:generate` (needs a dev Postgres), review SQL, commit.
- Parser accepts `vmess://` (base64 JSON), `vless://`, `ss://` (base64 and method:pass forms), `trojan://`, and base64-encoded clash-style YAML; bad lines skipped and counted, never abort whole parse.
- Anycast = availability score 0..1 over the last 10 fresh service checks: `losses / window.length` (`profiles.anycastWindow jsonb boolean[]`). Regex `/anycast|auto/i` in `remarks`/`name` → `1.0`; `servicesFingerprint` change clears the window. `null` only for legacy/unscanned rows. Never a boolean.
- `anycast_scores` is informational only — a `(profileId, resolvedIp)` lookup for the public feed's `resolvedIp`. `anycastMinSamples` stays in API/DB for compatibility but is unused; `anycastThreshold` stays default `0.5`, editable in `/settings`.
- Region/country detection intentionally OUT (see `PLAN.md`).
- First run: `GET /api/auth/first-run` drives `/setup`; setup blocked once an admin exists.
- Scanner: cron ticks every minute, gated by `settings.intervalSeconds` (default 300) + manual trigger; `running` flag prevents overlapping runs. Scan profiles via `concurrency` worker pool (default 10). Fetch failures set subscription status `error`, preserve previously parsed profiles.
- Service check: `profiles` has `serviceIds jsonb` (reachable IDs only), `servicesCheckedAt timestamp`, `servicesFingerprint varchar`. `scanner_settings.serviceCheckExpirationSeconds` (default 3600) gates rechecks. Due when timestamp null, fingerprint differs (enabled-service set, resolved deep-probe settings/URLs changed), or elapsed >= expiration. Deep-probe: all service test URLs fetched in parallel through the same xray proxy session; success = accepted status (custom/global codes, empty ⇒ any 2xx) + optional min body bytes (per-URL custom or global `serviceProbeBodyBytes`, 0 ⇒ status only). A service is reachable only when **all** its URLs pass; empty URL list never reachable. Only after a successful xray delay probe; on TCP fallback / xray session failure the stored results are kept untouched. No OS-proxy fallback.
- Per-service result: `profile_service_results` PK `(profileId, serviceProfileId)` stores latest `reachable`, `latencyMs` (whole-service elapsed), `failureCode` (`empty_urls|http_status|body_too_short|timeout|request_failed|core_error`), `message`, `checkedAt`. Feed/servers JSON rows carry `serviceDelays` map for requested services; feed `sort=latency_asc|latency_desc` with `services=` orders by median of requested services' latencies (NULLS LAST), then server `lastLatencyMs`, then id. `GET /api/servers` sort unchanged unless `services[]` given.
- `service-fingerprint` v2 includes resolved URL body/codes settings; legacy string URLs decode to rich defaults. Startup convert of legacy `online_services.testUrls text[]` → `jsonb` runs only with `DB_SYNCHRONIZE=true` (errors swallowed). Migration files exist: `1765500000000-BaselineSchema` and provider-chain `1765843200000-ProviderChainFeed`; prod uses migrations with `DB_SYNCHRONIZE=false`.

## Env / ports
- Root `.env.example`; `backend/.env` and `frontend/.env` exist locally (gitignored). Backend `PORT=3000`; Vite dev `5173`; prod nginx `80`; Caddy `${CADDY_PORT:-8080}`.
- Vars: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SYNCHRONIZE`, `DB_LOGGING`, `DB_SSL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`, `JWT_SECRET`, `PORT`, `FRONTEND_URL`, `BACKEND_PORT`, `FRONTEND_PORT`, `COMMON_DOMAIN`, `PANEL_SUBDOMAIN`, `BACKEND_SUBDOMAIN`, `CADDY_PORT`; frontend `VITE_API_URL`.
- Local `backend/.env` currently points at remote DB/Redis (`158.255.6.45:15432`, `158.255.6.45:16379`), not docker-compose defaults. Do not overwrite silently.
- CORS lives in NestJS (`FRONTEND_URL`); Caddy must not set `Access-Control-*` (see `DEPLOY.md`). `FRONTEND_URL` must equal exact panel origin.
- Hosts: `admin.mglaroute.ashen-hermit.space` → frontend, `api.mglaroute.ashen-hermit.space` → backend.

## Commands
```bash
cp .env.example .env
docker-compose up -d          # postgres 5432, redis 6379
pnpm install
pnpm dev                      # backend watch + vite dev
```
Prod: `docker-compose -f docker-compose.prod.yml up -d`; first-run at `https://admin.mglaroute.ashen-hermit.space/setup`.
Caddy only: `docker compose -f docker-compose.caddy.yml up -d` (needs external `proxy` network).

## Known gaps — do not claim done
- ~~`POST /api/subscriptions/:id/fetch` only downloads bytes; it does not parse or persist profiles.~~ FIXED: fetches, parses, upserts profiles, marks missing ones, updates count/status (`subscriptions.service.ts`).
- ~~Scanner reads `concurrency` but scans profiles sequentially; no concurrency cap implemented.~~ FIXED: worker pool honors concurrency.
- ~~Cron interval fixed at 5 min; `intervalSeconds` setting is logged only, never applied.~~ FIXED: cron ticks every minute, gates on `intervalSeconds`.
- `latencyThresholdMs` and `anycastMinSamples` retained for API/UI compatibility, unused by scanner. `delayMode` read by scanner but not persisted in settings DTO/entity.
- No `mglaroute-vpn-client` in this workspace. (Migrations now exist: baseline + one-shot `migrate` in prod deploy.)

## Conventions
- Terse output (caveman rules at `C:\Users\hermit\.config\opencode\AGENTS.caveman.md`).
- Keep `PLAN.md` / `DEPLOY.md` / `README.md` / `docs/SETTINGS.md` in sync when behavior changes.
- Backend and client concerns stay separate; shared API/config contracts documented at workspace root.
