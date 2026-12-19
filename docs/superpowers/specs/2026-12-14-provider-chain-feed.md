# Provider-aware feed: two-hop RU proxy -> target VPN checks

Date: 2026-12-14. Updated: 2026-12-16 (GeoNode proxy list, ASN/ISP provider model).

## Backlog Ready Spec

### Verdict
READY WITH RISKS

### Source
User request (intent):
- Server ISP differs from client ISPs; server may have several providers. Need check servers by connecting in a two-hop chain: first a Russian provider proxy (e.g. MTS/T2), then the target foreign VPN server.
- Goal: `GET /api/feed` accepts a `provider` parameter and returns servers available for that provider. For a selected provider, reachability means successfully reaching the target VPN server through that provider's proxy. If the original/direct path fails, the same chained probe must also measure online services.
- Decisions confirmed with requester:
  - Provider proxies managed by new CRUD in admin panel.
  - If chained target check fails, server is excluded from feed for that provider; no fallback to direct/stale results.
  - Per-provider reachability, latency, service results and anycast stored separately.
  - Provider checks run in background scanner on the same schedule as normal checks (not on feed request).
  - Per-provider depth: reachability + latency + online services + anycast, same as normal scan.
- GeoNode source provided: `https://proxylist.geonode.com/api/proxy-list?country=RU&page=1&limit=500&sort_by=responseTime&sort_type=asc`.
  - Live sample: 424 rows; protocols `socks5` 293, `http` 53, `https` 35, `socks4` 43. Fields include `ip`, `port`, `protocols`, `asn`, `isp`, `org`, `city`, `latency`, `responseTime`, `upTime`, `upTimeTryCount`, `lastChecked`.
  - Known ASNs/ISPs: `AS12389` (Rostelecom), `AS8359` (MTS), `AS9123` (TIMEWEB), etc.
- Decisions confirmed after GeoNode review:
  - Provider = ASN/ISP identity with a pool of GeoNode proxies, not one proxy per provider row. Probe uses one live proxy from that provider's pool; dead proxies are filtered out.
  - GeoNode list loaded by scheduled auto-sync into DB cache with manual sync trigger. No live GeoNode call on feed request.
  - First-hop protocols: `socks5`, `http(s)` from GeoNode plus manually configured `vless|vmess|trojan|ss` URIs. `socks4` excluded.

Related issues: none found in repo/visible git state.
Related code:
- `backend/src/feed/{feed.controller.ts,feed.service.ts,dto/feed-query.dto.ts,feed.module.ts}`; `backend/src/query/{server-filter.ts,query.dto.ts,query.service.ts}`.
- `backend/src/scanner/{scanner.service.ts,xray-delay.service.ts,xray-outbound.builder.ts,service-check.service.ts,service-fingerprint.ts,anycast.service.ts,profile-service-result.entity.ts,scan-history.entity.ts,anycast-scores.entity.ts,scanner.module.ts}`.
- `backend/src/profiles/profile.entity.ts`; `backend/src/online-services/` as CRUD template.
- `backend/src/app.module.ts`; `backend/src/common/http/` for outbound HTTP client patterns.
- `frontend/src/App.tsx`, `components/layout/Layout.tsx`, `components/FeedLinkPanel.tsx`, `pages/{OnlineServicesPage.tsx,ServersPage.tsx,SettingsPage.tsx}`, `lib/api.ts`.

### User Outcome
Operator can register provider identities (ASN/ISP, e.g. MTS `AS8359`) and see their GeoNode proxy pools in the admin panel. Public feed clients can request `/api/feed?...&provider=<id-or-slug>` and receive only servers proven reachable through a live proxy from that provider's pool. Results are produced by scheduled background scans through a real two-hop chain, so they reflect that provider's routing rather than the hosting server's direct ISP. Online-service checks and anycast scoring are per provider.

### Problem
Current scanner creates a local xray process for a single target profile and sends all outbound traffic directly from the hosting server. Feed filters `profile.lastReachable`, `lastLatencyMs`, `serviceIds`, `serviceDelays` and global `anycastScore`; it has no notion of source provider. Therefore a server can appear reachable/unreachable according to the hosting server's provider, not the provider used by the client. Direct probing cannot reproduce cases where the target is reachable only through an RU proxy hop.

### Scope
In:
- New `provider-proxies` backend module:
  - `ProviderProxy` entity: `id`, unique `slug`, `name`, `asn` (e.g. `AS8359`), `isp` (free text), `enabled`, timestamps. Provider identity = ASN (+ ISP label).
  - `ProviderProxyEndpoint` entity: `id`, `providerId`, `protocol` (`socks5|http|https|vless|vmess|trojan|ss`), `host`, `port`, `configUri` (nullable; v2ray URI for manual protocols), `priority`, `enabled`, `lastCheckedAt`, `lastCheckOk`, `healthLatencyMs`, timestamps.
  - REST CRUD for providers and endpoints: `GET|POST /api/providers`, `GET|PUT|DELETE /api/providers/:id`, `GET|POST /api/providers/:id/endpoints`, `PUT|DELETE /api/providers/:id/endpoints/:endpointId`, `POST /api/providers/sync`, `POST /api/providers/:id/refresh`.
  - DTO validation: URI endpoints must parse with existing parser; host/port endpoints require valid host and port 1..65535; ASN normalized to `AS\d+` when supplied.
  - Admin UI: provider list/create/edit/delete/enable, endpoint list/edit/delete/add, sync status.
- GeoNode sync service:
  - Fetch `https://proxylist.geonode.com/api/proxy-list?country=RU&page=1&limit=500&sort_by=responseTime&sort_type=asc` via existing axios HTTP client (no env proxy).
  - Upsert endpoints by `(host, port, protocol)` under matching provider `(asn, isp)`, preserving manual endpoints and operator `enabled=false` overrides.
  - Update `healthLatencyMs`, `lastCheckedAt`, `lastCheckOk` from GeoNode `responseTime`/`upTime`; never overwrite operator-set `enabled=false`.
  - Scheduled sync interval configurable in `scanner_settings` (default e.g. 3600s); manual `POST /api/providers/sync`.
  - Exclude `socks4`; accept `socks5`, `http`, `https`, plus manual v2ray URIs.
- Xray two-hop chain support:
  - Extend delay-config builder so primary target outbound dials through a selected provider endpoint via Xray `streamSettings.sockopt.dialerProxy` pointing at provider outbound tag.
  - Support provider outbound types: `socks` (socks5), `http`, and v2ray protocols via existing `buildXrayOutbound`.
  - Local mixed inbound remains the only probe endpoint; first hop sees real server IP, second hop is target VPN.
  - No direct/global proxy fallback for chained probes.
- Background per-provider scanning:
  - Scanner iterates enabled providers and active/present target profiles according to `intervalSeconds`; selects a healthy enabled endpoint from provider pool (round-robin/random by `priority` + `lastCheckOk`), marks endpoint unhealthy on failure and rotates on retry within configured attempt limit.
  - For each pair, after successful chain establishment: measure target latency, run online-service checks through the same local client proxy, and update anycast with the same rules as normal scan.
  - If provider outbound or target handshake/probe fails: mark per-provider reachability false, record failure code/message, do not run service checks, and exclude from provider feed.
  - Honor existing `concurrency`, `timeoutMs`, `serviceCheckExpirationSeconds` and fingerprint rules; cap provider×profile fan-out and avoid all pairs at once.
- Per-provider persistence:
  - New table(s) keyed by `(profileId, providerId)` for reachability/latency/anycast/checkedAt and `(profileId, providerId, serviceProfileId)` for service results. Exact split is implementation choice; public contract must expose distinct per-provider values.
  - New per-provider anycast window/score or equivalent storage; never overwrite global/direct anycast.
  - Include selected provider identity/endpoint config in service fingerprint so changing a provider URI or switching endpoint invalidates stale service results.
- Feed/API:
  - Add `provider` query param to `FeedQueryDto` and `QueryServersDto`; accept provider id or slug. Invalid/unknown/disabled provider with `provider` supplied → consistent 400 or empty result; document chosen behavior.
  - Shared `applyServerFilters` gains provider-aware filtering: when `provider` present, require a fresh per-provider reachable result and read latency/services/anycast from that provider's data, not global columns.
  - `format=subscription` returns target profile URIs unchanged, but only for servers passing the provider filter.
  - `format=json` rows include `provider` id/slug and per-provider values for `latencyMs`, `reachable`, `services`, `serviceDelays`, `anycastConfidence`, `anycastSamples`, `servicesCheckedAt`, `lastScannedAt`.
  - `GET /api/servers` supports same `provider` filter for consistency; `/api/feed/services` unchanged.
  - Swagger `@ApiQuery` lists updated params.
- Frontend:
  - New `ProvidersPage` + route + navigation item.
  - Feed builder form gains provider selector; server list gains provider filter and shows provider-specific values when selected.
- Tests + docs:
  - Unit tests for DTO, provider CRUD, GeoNode sync mapping, chain config, feed filter/sort, scanner per-provider flow, fingerprint invalidation.
  - Update `AGENTS.md`, `PLAN.md`, `README.md`; update API/data tables/settings sections and migration docs.

Out:
- Independent provider-proxy reachability checks not tied to target probing (not requested).
- Rotation/failover across multiple providers inside one `provider=` request (one provider = one ASN/ISP pool).
- Client-side VPN chain config / v2rayN subscription changes; feed still returns ordinary target URIs.
- Region/country detection (project non-goal).
- `socks4` first hop (excluded).
- Feed-time on-demand scanning (explicitly rejected).
- Reliance on `synchronize` in prod: add a reviewed TypeORM migration under `backend/src/migrations/` and wire into one-shot `migrate` service.

### Proposed Implementation Direction
Likely files/modules:
- New: `backend/src/provider-proxies/` (entities, controller, service, sync service, dto, module).
- New: per-provider result/score entities under `backend/src/scanner/` (or dedicated module).
- Modify: `backend/src/scanner/{xray-outbound.builder.ts,xray-delay.service.ts,scanner.service.ts,service-fingerprint.ts,scanner.module.ts}`.
- Modify: `backend/src/feed/{feed.controller.ts,feed.service.ts,dto/feed-query.dto.ts,feed.module.ts}`, `backend/src/query/{server-filter.ts,query.dto.ts,query.service.ts}`.
- Modify: `backend/src/settings/{settings.entity.ts,settings.service.ts,dto/update-settings.dto.ts}` for GeoNode sync interval if not in provider module.
- Modify: `backend/src/app.module.ts`; `backend/src/migrations/`; frontend files listed above; docs/tests.
Implementation notes:
- Reuse `ParserService.parseLine` / `buildXrayOutbound` for manual v2ray endpoints. For GeoNode socks/http endpoints, build native Xray `socks`/`http` outbounds.
- Chain syntax to verify against pinned xray `v26.11.9`: primary outbound gets `streamSettings.sockopt.dialerProxy = <provider outbound tag>`; outbounds array contains primary first, provider hop second, `freedom/direct` last. Reality/chained-hop compatibility is known-risky; test with real configs.
- Endpoint health: maintain `lastCheckOk`, `lastCheckedAt`, `healthLatencyMs`; skip disabled/unhealthy endpoints; rotate on failure. No direct fallback.
- Failures: provider config parse error = config validation error; chained handshake/probe error = scan failure with `failureCode` such as `provider_dial_failed`, `target_unreachable`, `timeout`, `service_*`.
- Per-provider freshness checked before serving feed; stale results must not masquerade as current availability.
- Existing global/direct scan unchanged when `provider` absent.
Reuse existing code:
- `buildXrayOutbound` + `buildDelayConfig`.
- `ServiceCheckService.checkServiceProfile`.
- `AnycastService.applyScore` semantics, provider-scoped.
- CRUD/UI patterns from `online-services` and `subscriptions`.
- Shared `applyServerFilters`/`applyServerSort`.

### Acceptance Criteria
- [ ] Admin can create/update/delete providers by ASN/ISP and manage their proxy endpoint pools (GeoNode + manual).
- [ ] `POST /api/providers/sync` and scheduled sync import RU `socks5|http|https` proxies from GeoNode, grouped by ASN/ISP, skipping `socks4`; manual endpoints preserved; disabled endpoints never re-enabled by sync.
- [ ] Background scan performs a two-hop chain for each enabled provider and present target profile: local probe client -> healthy provider endpoint -> target VPN.
- [ ] A target failing through a chosen provider is stored as unreachable for that provider and is absent from `/api/feed?provider=...`; no direct fallback.
- [ ] A target reachable through a chosen provider has per-provider latency, service results and anycast stored independently of global/direct results.
- [ ] Online-service checks run only after target reached through the chain, using the same local proxy session.
- [ ] `/api/feed?format=json&provider=<id-or-slug>` returns only provider-reachable servers and per-provider fields.
- [ ] `/api/feed?format=subscription&provider=<id-or-slug>` returns only provider-reachable target URIs unchanged.
- [ ] `/api/servers?provider=<id-or-slug>` applies same filter.
- [ ] Requests without `provider` retain existing global/direct behavior.
- [ ] Provider endpoint failure rotates to another endpoint in pool within attempt limit; all failed = provider unreachable result.
- [ ] Changing provider endpoint config invalidates that provider's cached service results.
- [ ] Frontend has provider CRUD page with endpoints; feed builder and server list can select provider.
- [ ] Reviewed migration added; prod path uses one-shot `migrate` service, no reliance on prod `synchronize`.
- [ ] Automated tests cover DTO parsing, GeoNode mapping, chain config, feed exclusion, per-provider storage and scanner flow; builds/tests pass.

### Validation
Automated:
- Backend package test script (see `backend/package.json`), frontend build.
- New specs: provider-proxies CRUD/sync, xray-outbound.builder, xray-delay.service, scanner.service, service-fingerprint, feed-query.dto, feed.service, server-filter, query.dto, migration smoke.
Manual:
- Run provider sync; inspect ASN/ISP grouping and endpoint pool in admin panel.
- Add manual v2ray endpoint, trigger scan, inspect stored per-provider results.
- Request feed with/without `provider`; confirm exclusion only with param and JSON per-provider values.
- Disable/kill one endpoint; confirm rotation to another endpoint in same provider pool.
- Confirm no direct fallback when provider hop fails.
- Verify migration applies to a pre-migration DB without data loss.

### Risks And Dependencies
- Xray `dialerProxy`/sockopt semantics vary by version/transport; pinned core `v26.11.9`. Reality/hop compatibility risky; validate with real config.
- GeoNode proxies are public/untrusted and volatile; hygiene: no credentials reuse, redact endpoint addresses from logs, treat list as cached hints not authoritative availability.
- Provider credentials are sensitive for manual v2ray URIs; authenticated-admin-only API and redacted logs.
- Provider×profile×endpoint fan-out can be large; concurrency and schedule must prevent socket/CPU exhaustion.
- No client provider chain config change; only server-side verification path changes.
- New migration must be reviewed; prod `DB_SYNCHRONIZE=false`.
- Stale per-provider results intentionally yield empty provider feed.

### Open Questions
- None blocking. Implementation plan must choose exact per-provider table layout, unknown/disabled provider response, endpoint rotation algorithm, and sync interval default.

### GitHub Issue Body
Title: `Feed: provider-aware server checks through RU proxy chain`

Body: use Verdict, User Outcome, Scope, Acceptance Criteria and Validation above verbatim; link this spec.
