## Backlog Ready Spec

### Verdict
READY WITH RISKS

### Source
User request (intent):
- "я нашел сайт со списком РФ серверов, как раз для проверки провайдеров, его можно попробовать. плюс там есть не только российские сервера но еще и зарубежные. но он отдает готовый html на запрос с payload ... то есть нужно для него отдельный парсер написать"
- Follow-up: "только давай сделаем парсер немного отдельно, не совсем захардкоденым в код провайдеров, чтобы можно было переиспользовать для подписок"
- Confirmed decisions:
  - Link spys.one rows to `provider_proxies` via ASN through ORG aliases + create new ORG-based providers for unmatched ORGs.
  - Parse `RU` by default plus a configurable country-code list (for foreign servers).
- Related issues: none (no `.git` / GitHub issues in this workspace yet).
- Related code: `backend/src/provider-proxies/geonode-sync.service.ts`, `backend/src/provider-proxies/provider-sync.cron.ts`, `backend/src/provider-proxies/providers.service.ts`, `backend/src/provider-proxies/providers.controller.ts`, `backend/src/provider-proxies/provider-proxies.module.ts`, `backend/src/provider-proxies/provider-endpoint.entity.ts`, `backend/src/provider-proxies/provider-endpoint.entity.ts`, `backend/src/scanner/parser.service.ts`, `backend/src/subscriptions/subscriptions.service.ts`, `backend/src/settings/settings.entity.ts`, `backend/src/settings/dto/update-settings.dto.ts`, `backend/src/settings/settings.controller.ts`, `frontend/src/pages/ProvidersPage.tsx`, `frontend/src/pages/SettingsPage.tsx`, `backend/src/migrations/1765843200000-ProviderChainFeed.ts`.

### User Outcome
Provider endpoint pool gains free RU (and optionally foreign) HTTP/HTTPS/SOCKS5 proxies from spys.one, mapped to existing ASN providers or new ORG-based providers. Parser lives in a standalone, reusable module that can later feed subscriptions too.

### Problem
Current provider pool only syncs GeoNode (`GEONODE_URL`, `country=RU`, JSON API). spys.one returns a large HTML table (781 RU proxies observed on 2026-12-23) only on a POST with `application/x-www-form-urlencoded` body; it includes hostname/ORG and plain protocol (HTTP/HTTPS/SOCKS5) plus uptime/latency/check date. No parser exists for this payload.

### Scope
In:
- New standalone module `backend/src/proxy-sources/` (or `backend/src/parsers/spys-one/`): pure, NestDI-free parser `SpysOneHtmlParser` that turns raw HTML string into normalized `SpysOneProxyRow[]`; zero DB/HTTP/provider coupling. Reusable by provider sync and future subscription ingestion.
- Parser handles:
  - Packed JS `<script>` with `eval(function(p,r,o,x,y,s){...})` defining numeric XOR tokens; unpack tokens to a `Record<string, number>` map (do NOT `eval` untrusted JS in prod — implement deterministic binary-pack + XOR decoder, or restricted tokenizer for the known `p,r,o,x,y,s` form).
  - Port expression in first cell: `<script>document.write(":"+(TOKEN^TOKEN)+(TOKEN^TOKEN)...)</script>`; decode digits by XOR of two tokens from the map, concatenate to port (1..65535).
  - Row `<tr class=spy1x...>` cells: address + port script, proxy type (`SOCKS5`, `HTTP`, `HTTPS` incl. `HTTP`+<font>S</font> + `(Squid)`), anonymity, country/city, hostname + `(ORG)`, latency, speed table, uptime `N% (k)`, check date.
  - Protocol mapping: `SOCKS5` → `socks5`; `HTTP` + `S` → `https` (or `http` if `SSL-`? see Open Questions); `HTTP` → `http`; `SOCKS4` / anything else skipped and counted.
  - Extract ORG from `(ORG)` in hostname cell; fall back to hostname or `'Unknown'`. Extract country code from leading `RU`/`XX` in country cell.
  - Health info: uptime percent, latency (seconds), up/last-check timestamp parsed as `dd-mon-yyyy HH:mm` (GMT+03 per page header) — convert to Date or treat as informational; uptime % + latency > 0 ⇒ `lastCheckOk=true`.
  - Malformed rows skipped and counted; never abort whole parse.
- Dedicated fetcher `SpysOneClient` (inside same module) that POSTs to `https://spys.one/free-proxy-list/{CODE}/` with `content-type: application/x-www-form-urlencoded`, body `xx00=&xpp=5&xf1=0&xf2=0&xf4=0&xf5=0`, `proxy: false`, explicit timeout (e.g. 30000ms; the page is slow / large ~500 rows, observed 25s timeout on partial download and connection reset on 60s retry). Accepts country code; validates uppercase 2-letter code before URL interpolation.
- Provider sync adapter `SpysOneSyncService` (new file, reuse pattern from `geonode-sync.service.ts`):
  - For each parsed row: ORG → provider identity via configurable ORG alias mapping (e.g. `MTS`/`МТС` → `AS8359`/`as8359`, `МТС`/`T2`/`Tele2` → respective ASN slug; exact alias table to be defined in implementation from GeoNode ISP data). Existing ASN providers matched by slug/alias; unmatched ORG creates provider with slug `org-<normalized-org>` (or `org-<hash>` for long/non-latin), `asn` = `''` or `'UNKNOWN'` (column is `NOT NULL varchar`, no CHECK constraint), `isp` = ORG, `name` = ORG, `enabled: true`.
  - Upsert endpoint `(providerId, protocol, host, port)` with `configUri: null`, `priority: 0`, `enabled: true`, plus health fields; skip if existing row has `configUri !== null` (same as GeoNode sync); map Postgres `23505` gracefully if needed.
  - Return result `{ providers, endpoints, skippedUnsupported, skippedInvalid }` shaped like `GeoNodeSyncResult` so UI can display it.
- Settings: add `spysOneEnabled` (default `false`, opt-in), `spysOneCountries` (default `'RU'`, comma-separated uppercase ISO-2 codes), `providerSyncIntervalSeconds` OR reuse `geonodeSyncIntervalSeconds` for combined cron gate; add `spysOneOrgAliases` optional JSON/text map if aliases should be editable.
- Cron: `ProviderSyncCronService` calls both GeoNode sync and spys.one sync under the existing `geonodeSyncIntervalSeconds` gate when `spysOneEnabled=true`; failure in one source logged without blocking the other. Manual `POST /api/providers/sync` runs both; `POST /api/providers/:id/refresh` also refreshes from spys.one when provider has no ASN or ORG alias matches it.
- Unit tests (Jest, existing harness pattern): fixture HTML with packed script + port script + 2-3 rows (SOCKS5, HTTPS, HTTP, SOCKS4, malformed), token unpack, country validation, ORG-alias mapping + new ORG provider creation, endpoint upsert/dedup, `spysOneEnabled=false` cron skip.
- Docs: update `AGENTS.md` and `PLAN.md` for new source, settings, parser module; keep `DEPLOY.md`/`README.md` in sync if settings surface changes.

Out:
- No live spys.one scraping of all countries at once; no CAPTCHA/anti-bot solving, no cookie/session persistence or browser automation.
- No change to provider endpoint protocol enum or provider-chain scan algorithm.
- No subscription UI/API changes in this task (parser is only made reusable, not wired into `SubscriptionsService` yet).
- No V2Ray/configUri profiles from spys.one (HTML only has plain HTTP/HTTPS/SOCKS5).
- No new DB tables/migration required (all fields fit existing `provider_proxies` / `provider_proxy_endpoints` / `scanner_settings`; if new settings columns are added, extend existing migration strategy per `DB_SYNCHRONIZE=false` in prod — see Risks).

### Proposed Implementation Direction
Likely files/modules:
- `backend/src/proxy-sources/spys-one/spys-one.parser.ts` (pure HTML → rows, no Nest dependencies)
- `backend/src/proxy-sources/spys-one/spys-one.parser.spec.ts`
- `backend/src/proxy-sources/spys-one/spys-one.client.ts` (HTTP POST fetch by country)
- `backend/src/proxy-sources/spys-one/spys-one.types.ts`
- `backend/src/proxy-sources/spys-one/index.ts` (barrel export)
- `backend/src/proxy-sources/proxy-sources.module.ts` (exports parser + client)
- `backend/src/provider-proxies/spys-one-sync.service.ts` (provider/endpoint persistence + ORG alias map)
- `backend/src/provider-proxies/spys-one-sync.service.spec.ts`
- `backend/src/provider-proxies/provider-proxies.module.ts` (imports ProxySourcesModule, registers SpysOneSyncService)
- `backend/src/provider-proxies/providers.service.ts` / `providers.controller.ts` (wire syncAll/refresh)
- `backend/src/provider-proxies/provider-sync.cron.ts` / `.spec.ts`
- `backend/src/settings/settings.entity.ts`, `backend/src/settings/dto/update-settings.dto.ts`, `backend/src/settings/settings.controller.ts`, `backend/src/settings/settings.service.ts`
- `frontend/src/pages/SettingsPage.tsx`, `frontend/src/pages/ProvidersPage.tsx`
- `backend/src/migrations/<timestamp>-SpysOneSettings.ts` (only if new DB columns; review SQL, prod uses migrations)

Implementation notes:
- Observed real response structure (2026-12-23):
  - Form: `<form method='post' action='/free-proxy-list/RU/'>` with hidden `xx00`, `<select name=xpp>` (`0=30 ... 5=500`), `xf1` (anonymity), `xf2` (SSL), `xf4` (port), `xf5` (type), `xf3` (sort, disabled).
  - Packed script: `eval(function(p,r,o,x,y,s){...}('o=D^C;...',60,60,'^^^^^^^^^^TwoZeroOne^Seven^Three7Three^...'.split('\u005e'),0,{}))` — decoded globally defines ~30 numeric tokens like `OneNineFourZero=3430`, `Two5Five=3431`, `SevenEightSeven=9444`, `ZeroNineEightEight=9452`, `Six5Two=11287`, `ThreeSixNineNine=2507`, `FiveFourSix=2507`, `Zero6FiveFive=11285`, `Seven8SixFour=5709`, `TwoZeroOne=5710`. Port cell uses `document.write(":"+(OneNineFourZero^Two5Five)+(ThreeSixNineNine^FiveFourSix)+...)` → digits `8080`. Tokens change per response; never hardcode values.
  - Row example: `<tr class=spy1xx ...><td colspan=1><font class=spy14>92.43.166.54<script>document.write(":"+(...))</script></font></td><td colspan=1>SOCKS5</td><td colspan=1><font class=spy1>HIA</font></td><td colspan=1><font class=spy14>RU <font class=spy1>Sergiyev Posad (<font class=spy14>Moscow Oblast</font>)</font></font></td><td colspan=1><font class=spy1>92-43-166-54.lansp.ru</font> <font class=spy14>(Infotelecom SP Ltd.)</font></td><td colspan=1><font class=spy1>3.407</font></td>...<td colspan=1><font class=spy1><acronym title='3 of 10 - last check status=OK'>30% (3) ...</acronym></font></td><td colspan=1><font class=spy1><font class=spy14>23-dec-2026</font> 16:30 ...</font></td></tr>`.
  - Page claims 781 proxies but POST with `xpp=5` timed out at 25s after 22KB and reset at 60s; treat fetch as flaky, avoid retry storms, use generous timeout and partial-failure logging.
- Keep `SpysOneHtmlParser` pure (`parse(html: string): { rows: SpysOneProxyRow[]; skipped: number }`) so future subscription ingestion can call it directly without provider DB context; optionally add `toSubscriptionUri(row)` helper later (out of scope now).
- Reuse existing endpoint upsert/dedup semantics from `GeoNodeSyncService.syncRow`; do not duplicate raw SQL.

Reuse existing code:
- `GeoNodeSyncService` patterns for provider identity, health mapping, endpoint upsert, `processed` set, `23505` handling.
- `ProvidersService.saveEndpoint` unique-violation handling.
- `ProviderSyncCronService` interval gate + `inFlight` guard.
- `ParserService.parseSubscriptionText` stays unchanged; only the new parser module is reusable.

### Acceptance Criteria
- [ ] `SpysOneHtmlParser` is a standalone pure module with no imports from `provider-proxies`, TypeORM, or NestJS providers; unit-tested with a saved HTML fixture from `https://spys.one/free-proxy-list/RU/`.
- [ ] Parser decodes packed XOR token script + `document.write(":"+(A^B)+...)` port expression into numeric port 1..65535 without `eval` of arbitrary JS.
- [ ] Parser extracts `host`, `port`, `protocol` (`socks5|http|https`), `country`, `org`, `anonymity`, `hostname`, `latency`, `uptime`, `checkedAt`; skips `socks4` and malformed rows with counts.
- [ ] `SpysOneClient` POSTs form payload to country-specific URL, validates country code, respects timeout, and returns raw HTML; fetch errors are logged and do not crash cron/manual sync.
- [ ] `SpysOneSyncService` maps ORG to existing ASN provider via alias table, creates new ORG provider when no alias matches, and upserts endpoints honoring unique constraint and `configUri !== null` guard.
- [ ] `spysOneEnabled` (default `false`) and `spysOneCountries` (default `'RU'`) exposed via `GET/PUT /api/settings` and editable in SettingsPage; multiple countries produce separate POST requests aggregated into one sync.
- [ ] `POST /api/providers/sync` and `POST /api/providers/:id/refresh` include spys.one results; `ProviderSyncCronService` respects `spysOneEnabled` and `geonodeSyncIntervalSeconds`.
- [ ] All existing Jest specs plus new parser/sync/cron specs pass; backend builds (`pnpm --dir backend build` or equivalent test/build command).
- [ ] `AGENTS.md` and `PLAN.md` updated with new parser module and settings.

### Validation
Automated:
- `pnpm --dir backend test` (or `pnpm --dir backend test -- --runInBand`), `pnpm --dir backend build`
- `pnpm --dir frontend build` (if settings UI changed)
Manual:
- `PUT /api/settings` with `spysOneEnabled: true`, `spysOneCountries: 'RU'`; call `POST /api/providers/sync` and inspect `providers` / `endpoints` counts plus `GET /api/providers` and `GET /api/providers/:id/endpoints` for ORG-derived providers and decoded ports.
- Confirm no duplicate `23505` 500s on repeated sync.

### Risks And Dependencies
- **Prod DB schema**: `scanner_settings` new columns require a reviewed migration; `DB_SYNCHRONIZE=false` in prod. Existing `provider_proxies.asn` is `NOT NULL` so ORG-created providers need a non-null sentinel (e.g. `''` or `'UNKNOWN'`).
- **Site instability**: spys.one POST responses are slow/large, timed out at 25s and reset at 60s in local testing. Needs generous timeout, single in-flight sync, and no abort of GeoNode sync on spys.one failure.
- **Anti-bot / token format drift**: packed script and token names change per response; parser must derive tokens dynamically and fail gracefully on unknown structure. No CAPTCHA handling.
- **ORG ↔ ASN mapping accuracy**: ORG strings from spys.one are free text and may not match GeoNode ISP; alias map is best-effort, so mis-mapping to wrong ASN provider could pollute provider chain results. Consider disabling unmatched ORG providers by default or requiring explicit enable (decision deferred to implementation).
- **Protocol semantics**: `HTTP` + `<font>S</font>` marker means HTTPS/SSL proxy; confirm mapping to `https` endpoint protocol works with `provider-outbound.builder.ts` (plain `https` supported).
- **Subscription reuse**: parser is decoupled now, but actual spys.one → subscription profile ingestion is not implemented by this spec.

### Open Questions
- Should `HTTP` with SSL marker (`<font>S</font>`, e.g. `HTTPS (Squid)`) map to `https` or `http` for provider outbound? Check `provider-outbound.builder.ts` behavior before fixing.
- Should newly created ORG providers be `enabled: true` by default (GeoNode behavior) or `enabled: false` until reviewed? Recommend `enabled: true` to match GeoNode and avoid an extra review step, unless mis-mapping risk wins.
- Exact ORG alias table for RU ISPs (MTS, T2/Tele2, Megafon, Beeline, Rostelecom, etc.) — populate from GeoNode ISP data during implementation.
- Keep existing `geonodeSyncIntervalSeconds` as the single sync gate or add a separate `spysOneSyncIntervalSeconds` setting? Recommend reusing existing gate to avoid setting sprawl.

### GitHub Issue Body
Title: `Provider sources: reusable spys.one HTML parser + provider sync`

Body:
Add standalone spys.one HTML parser (packed XOR token/port decoding, ORG/country/protocol/health extraction) reusable for both provider sync and future subscriptions; wire into provider sync via `spysOneEnabled` + `spysOneCountries` settings with ORG→ASN alias mapping and new ORG providers. Verdict READY WITH RISKS. See `backlog/spys-one-proxy-source.md` for full spec, acceptance criteria, and validation.
