# mglaroute-vpn-server — Design + Implementation Plan

Stack (from AGENTS.md): NestJS backend, Vite + React + Zustand + shadcn/ui frontend.
DB: PostgreSQL (durable config + scan history) + Redis (cache, scan state, rate limit, optional queue).

## Scope

Admin panel + background scanner for a fleet of VPN servers pulled from
subscriptions (v2rayN-compatible). Scanner measures real latency, tests
per-server reachability of named online services, and scores anycast /
auto-select servers from service-availability loss.

## Decisions (locked)

- Drop region/country detection. Different services disagree; meaningless.
- DB = PostgreSQL + Redis. Postgres holds config + scan history. Redis holds
  hot scan results, counters, rate-limit, optional BullMQ queue.
- Parser reuses v2rayN set: `vmess://`, `vless://`, `ss://`, `trojan://`,
  plus base64-encoded clash-style YAML (multi-profile).
- Anycast = availability score 0..1 over the last 10 fresh service checks, NOT a boolean.
  `score = losses / window.length`; `anycast|auto` in `remarks`/`name` → `1.0`;
  service-config change (`servicesFingerprint`) clears the window.

## Architecture (NestJS modules)

```
backend/
  auth/            setup (first-run admin), login, JWT sessions
  subscriptions/   SubItem CRUD + fetch/parse
  profiles/        ProfileItem parse, per-subscription server list
  online-services/ OnlineServiceProfile (name + urls) CRUD
  scanner/         cron: latency test, service reachability, anycast score
  query/           filtered/sorted server list API
  feed/            public server feed (raw subscription links or JSON details)
  settings/        scanner settings singleton
  common/          redis, postgres, http client, envelope reply
frontend/
  pages: Setup, Login, Dashboard, Subscriptions, OnlineServices,
         Servers, ScannerSettings, AnyCast
```

## Data model (PostgreSQL)

| table | purpose |
|---|---|
| `admin` | id, password_hash, created_at, is_setup (first-run gate) |
| `subscriptions` | mirrors v2rayN `SubItem`: id, remarks, url, more_url, enabled, user_agent, request_headers, filter, auto_update_interval, update_time, convert_target, memo, sort, pre_socks_port, custom_core_type |
| `profiles` | mirrors v2rayN `ProfileItem`: id, sub_id, config_type, address, port, password, username, network, flow, remarks, last_latency, last_seen, reachable, resolved_ips jsonb; plus `serviceIds jsonb` (reachable service IDs only, never names), `servicesCheckedAt timestamp`, `servicesFingerprint varchar`, `anycastWindow jsonb boolean[]`, `anycastScore`, `anycastSamples` |
| `online_service_profiles` | id, name, urls jsonb, enabled, is_default |
| `scanner_settings` | singleton: scan_interval, concurrency, connect_timeout, service_timeout, service_check_expiration_seconds (default 3600), anycast_min_samples (retained for API compatibility, unused), anycast_threshold (default 0.5, editable) |
| `scan_results` | id, profile_id, latency_ms, services jsonb {url:bool}, resolved_ips jsonb, scanned_at |
| `anycast_scores` | profile_id, resolved_ip, score (informational, written on every scan with a known IP), sample_count, last_updated — only a `resolvedIp` lookup for `/api/feed` |

## Scanner flow (cron, Node cron or BullMQ)

1. enabled subscriptions → fetch URL (UA + headers) → parse profiles
2. per profile: when the local xray binary exists, start one xray core and keep
   it for the whole probe; measure delay through its loopback proxy in the same
   session. Otherwise use the legacy TCP connect to address:port (no service
   check in that path).
3. after a successful xray delay (`latency !== null`) and only when the cached
   result is due — `servicesCheckedAt` null, fingerprint of the enabled-service
   set (ids + sorted URLs) changed, or elapsed >= `service_check_expiration_seconds`
   — GET every enabled service URL through that same proxy. A service counts as
   reachable only when ALL its test URLs pass deep-probe: accepted status (per-URL/
   global custom codes, empty ⇒ any 2xx) and, when deep-probe enabled, minimum
   response body bytes (per-URL custom or global `serviceProbeBodyBytes`, 0 = status
   only). Empty URL list never reachable. All URLs checked in parallel through the
   same proxy session with a per-URL timeout covering body read; failure codes:
   `empty_urls|http_status|body_too_short|timeout|request_failed`. Latest per-service
   outcome (reachable, latencyMs, failureCode, message, checkedAt) stored in
   `profile_service_results`. No OS-proxy fallback. On xray/session failure retry
   the whole session up to 3 times; if all attempts fail keep the previous result
   and retry next scan; a later unreachable scan does not clear it.
4. resolve DNS of profile address → record resolved IP
5. upsert `scan_results`, update `profiles` (last_latency, last_seen,
   serviceIds/servicesCheckedAt/servicesFingerprint, resolved_ips), and feed the
   anycast scorer only when step 3 ran a fresh check. `scan_history` keeps one
   row per scanned profile/service URL but is no longer used for scoring.

Anycast score: boolean window of the last 10 fresh checks, `true` = at least one
enabled service with a non-empty URL list was unreachable (`reachableCount <
expectedCount`). `score = losses / window.length`, denominator grows to 10 then
slides. `anycast|auto` in `remarks`/`name` → `1.0`. Fingerprint change clears the
window before the current check is recorded; cached service results add no entry.

## API routes (REST JSON, envelope like v2rayN `ApiReplies`)

- `POST /api/setup` — first-run admin create (blocked if admin exists)
- `POST /api/auth/login` → JWT
- `GET  /api/health`
- `GET /api/subscriptions`, `POST`, `GET/:id`, `PUT/:id`, `DELETE/:id`, `PUT/:id/toggle`
- `GET /api/subscriptions/:id/profiles`
- `GET /api/online-services`, `POST`, `PUT/:id`, `DELETE/:id`
- `GET /api/settings`, `PUT /api/settings`
- `POST /api/scanner/run`, `GET /api/scanner/status`
- `GET /api/servers` — query params:
  - `services[]` — all must be reachable
  - `anycast` = `true|false|any`
  - `limit`
  - `sort` = `latency_asc|latency_desc|confidence_desc`
  - `search` — remarks/address substring
- `GET /api/servers/:id/anycast`

## Phases

1. **Scaffold** — repo, NestJS, docker-compose (postgres+redis), frontend scaffold,
   auth + first-run setup, envelope reply, settings singleton
2. **Core CRUD** — subscriptions, profiles, online-services, settings endpoints
3. **Scanner** — parser, latency test, service reachability, availability-based anycast scoring,
   cron runner, manual trigger
4. **Query API** — `/api/servers` filtered/sorted, anycast endpoint
5. **Frontend** — all pages wired to API
6. **Polish** — docker, env config, tests, deploy notes

## Provider chain (implemented)

New backend module `provider-proxies/` and provider scan integration in `scanner/`.

- New tables: `provider_proxies`, `provider_proxy_endpoints`, `profile_provider_results`, `profile_provider_service_results`.
- Providers have unique `slug`; endpoints have protocol `socks5|http|https` (plain) or `vless|vmess|trojan|ss` (v2ray `configUri` only). `socks4` excluded.
- Provider param on `/api/feed` and `/api/servers` (`provider=<id-or-slug>`) accepts id or slug.
- Unknown or disabled provider → empty result (no error). Provider-scoped rows require fresh (within `providerResultExpirationSeconds`, default 900s) `reachable=true` rows; stale rows excluded. No direct/global fallback when `provider` is set; direct path unchanged without `provider`. Subscription format keeps target URIs unchanged.
- Settings defaults: `geonodeSyncIntervalSeconds=3600` (min 60), `providerResultExpirationSeconds=900` (min 60), `serviceCheckExpirationSeconds=3600` (min 60) for provider service delays.
- Scan resilience: provider scans cap at 200 `(profile, provider)` pairs per run and rotate leftovers; candidates yielding no target sample rotate instead of ending the chain; local session failures never persist endpoint failure; `lastCheckOk=false` retried after 10 min; duplicate endpoint → 409. Successful probes store endpoint `lastCheckedAt`, `lastCheckOk`, and `healthLatencyMs`; panel shows check timestamp with status below it.
- Scanner controls: `POST /api/scanner/stop` aborts the active scan via `AbortSignal`; `scanTimeoutSeconds` (60-86400) aborts long runs with status `timeout`. `maxProfilesPerScan` (1-10000) limits present profiles per run; the persisted `profileScanCursor` rotates through the slice and wraps. Stop/timeout block new work; status exposes `stopping`, heartbeat, phase/progress, and `lastScanResult.status`. Cron ticks skip while a scan is running without touching cron timestamps.
- GeoNode sync: opt-in via `geonodeEnabled=true`, URL built from `geonodeCountries='RU'` (one request per country; empty omits `country=`) and `geonodeLimit=500` (1..500); cron ticks every minute but only syncs when `geonodeSyncIntervalSeconds` elapsed; manual `POST /api/providers/sync`, per-provider refresh `POST /api/providers/:id/refresh`. Settings migration `1766800000000-ProxySourceSelection`.
- spys.one source (opt-in via `spysOneEnabled=false`, `spysOneCountries='RU'`, `spysOneXpp=0` with range 0..5 = 30..500 rows/country): standalone pure-TS HTML parser + client under `backend/src/proxy-sources/spys-one/` (no `eval`), POST `xpp=<spysOneXpp>` per country (`xpp=5` timed out live), `SOCKS5`→socks5, `HTTP S`→https, `HTTP`→http, SOCKS4 skipped; ORG alias table maps to existing ASN slugs, otherwise `org-<slug>` with `asn='UNKNOWN'`, `enabled=true`. Runs alongside GeoNode under the same sync gate and manual endpoints, with isolated error handling; manual `configUri` endpoints preserved. Settings migration `1766500000000-SpysOneSettings`.
- No CLIENT chain change: backend-only.

## Open questions

- Scanner: BullMQ queue vs plain cron. Default: plain `@nestjs/schedule` cron
  until load proves otherwise.
- Auth: JWT stateless vs session+Redis. Default: JWT (stateless, simple).
- Online services: ship built-in defaults (youtube, discord, google, etc.) or
  empty. Default: small built-in set, user can edit/delete.