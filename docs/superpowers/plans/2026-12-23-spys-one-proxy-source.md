# Implementation Plan: spys.one Proxy Source + Reusable HTML Parser

Spec: `backlog/spys-one-proxy-source.md`. Verdict READY WITH RISKS.

## Context & Verified Findings

Live spys.one `POST https://spys.one/free-proxy-list/RU/` with `content-type: application/x-www-form-urlencoded` returns HTML table of proxies. Verified 2026-12-23 with `xpp=0` (30 rows, 45KB, <2s); `xpp=5` (500 rows) timed out at 25s (22KB) and reset at 60s. Plan uses `xpp=0` for reliability (constant documented in code), timeout 30000ms, `proxy: false`.

Verified decoding algorithm (30/30 rows decoded on live sample):
1. Pack script: `eval(function(p,r,o,x,y,s){y=function(c){return(c<r?'':y(parseInt(c/r)))+((c=c%r)>35?String.fromCharCode(c+29):c.toString(36))};if(!''.replace(/^/,String)){while(o--){s[y(o)]=x[o]||y(o)}x=[function(y){return s[y]}];y=function(){return'\\w+'};o=1};while(o--){if(x[o]){p=p.replace(new RegExp('\\b'+y(o)+'\\b','g'),x[o])}}return p}('...',60,60,'...'.split('\u005e'),0,{}))`.
   Unpack deterministically in pure TS (no `eval`): emulate `y`/`s`/`x` loops to get final `p` string of form `WORD=1234^5678;WORD=7;...` where later statements can reference earlier `WORD` values. Build `Map<string, number>` by iterating statements in order: numeric literal → number; `A^B` → `map[A] ^ map[B]`.
2. First `<td>` of each proxy row: `<font class=spy14>IP<script>document.write(":"+(TOK^TOK)+(TOK^TOK)+...)</script></font>`. Concatenate single decimal digits obtained from each `(A^B)` XOR of the token map → port; validate 1..65535.
3. 9 `<td>` cells per row: `[0]` IP+port script, `[1]` proxy type (`SOCKS5`, `HTTP`, `HTTP`+`<font>S</font>` = https, trailing `(Squid)`/`(Mikrotik)` annotations), `[2]` anonymity, `[3]` country code + city/region, `[4]` hostname + `(ORG)`, `[5]` latency seconds (`3.407`), `[6]` speed table, `[7]` uptime `30% (3) -`, `[8]` check date `23-dec-2026 16:30 (58 mins ago)` (GMT+03).
4. Protocol mapping: `SOCKS5` → `socks5`; `HTTP` with `S` marker → `https`; `HTTP` → `http`; `SOCKS4`/other → skippedUnsupported.
5. ORG = text inside `(...)` in cell `[4]`, fallback hostname, then `'Unknown'`. Country = leading 2-letter uppercase code in cell `[3]`.
6. Health: `uptime` percent from `(\d+)%`, `latency` seconds → `healthLatencyMs = Math.round(seconds * 1000)`; `lastCheckOk = uptime > 0 && latency > 0`; `checkedAt` parsed from `dd-mon-yyyy HH:mm` as GMT+03 (`+03:00`), fallback `new Date()`.

Decisions on spec Open Questions:
- `HTTP S` maps to `https` (supported by `provider-outbound.builder.ts`: `streamSettings.security='tls'`).
- New ORG providers `enabled: true` (matches GeoNode behavior).
- Reuse `geonodeSyncIntervalSeconds` as single sync gate (no new interval setting).
- ORG alias table is best-effort static map (MTS/МТС → as8359, Megafon/Мегафон → as31133, Beeline/Билайн/Вымпелком → as3216, Rostelecom/Ростелеком → as12389, T2/Tele2/Теле2 → as47764, etc.); unmatched ORG → `org-<slug>` with `asn: 'UNKNOWN'`.

## File Structure

Create:
- `backend/src/proxy-sources/spys-one/spys-one.types.ts`
- `backend/src/proxy-sources/spys-one/spys-one.parser.ts`
- `backend/src/proxy-sources/spys-one/spys-one.parser.spec.ts`
- `backend/src/proxy-sources/spys-one/spys-one.client.ts`
- `backend/src/proxy-sources/spys-one/spys-one.client.spec.ts`
- `backend/src/proxy-sources/spys-one/index.ts`
- `backend/src/proxy-sources/proxy-sources.module.ts`
- `backend/src/provider-proxies/spys-one-sync.service.ts`
- `backend/src/provider-proxies/spys-one-sync.service.spec.ts`
- `backend/src/provider-proxies/org-aliases.ts`
- `backend/src/migrations/1766500000000-SpysOneSettings.ts`
- `backend/src/migrations/spys-one-settings.spec.ts`

Modify:
- `backend/src/settings/settings.entity.ts`, `dto/update-settings.dto.ts`, `settings.service.ts`, `settings.dto.spec.ts`
- `backend/src/provider-proxies/provider-proxies.module.ts`, `providers.service.ts`, `providers.service.spec.ts`, `providers.controller.ts`, `provider-sync.cron.ts`, `provider-sync.cron.spec.ts`
- `frontend/src/pages/SettingsPage.tsx`
- `AGENTS.md`, `PLAN.md`

## Tasks

### Task 1: Settings columns, DTO, migration, service defaults

Files: `settings.entity.ts`, `dto/update-settings.dto.ts`, `settings.service.ts`, `settings.dto.spec.ts`, `1766500000000-SpysOneSettings.ts`, `spys-one-settings.spec.ts`.

- Add to `ScannerSettings`:
  - `@Column({ default: false }) spysOneEnabled: boolean;`
  - `@Column({ type: 'varchar', default: 'RU' }) spysOneCountries: string;`
- `UpdateSettingsDto`:
  - `@IsOptional() @IsBoolean() spysOneEnabled?: boolean;`
  - `@IsOptional() @IsString() @Matches(/^[A-Z]{2}(,[A-Z]{2})*$/, { message: '...' }) spysOneCountries?: string;` (also allow empty string `''` to disable all countries — use `@Matches(/^([A-Z]{2}(,[A-Z]{2})*)?$/)`).
- `SettingsService.onModuleInit` defaults: `spysOneEnabled: false`, `spysOneCountries: 'RU'`.
- Migration `SpysOneSettings1766500000000`: `ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "spysOneEnabled" boolean NOT NULL DEFAULT false;` and `ADD COLUMN IF NOT EXISTS "spysOneCountries" character varying NOT NULL DEFAULT 'RU';`; `down()` drops both `IF EXISTS`. Mirror `1766304000000-ScannerControls.ts`.
- Tests: `settings.dto.spec.ts` new cases for accepting `spysOneEnabled`/`spysOneCountries`, rejecting invalid country list; `spys-one-settings.spec.ts` verifies up/down SQL idempotency.

### Task 2: Standalone reusable spys.one parser + client

Files under `backend/src/proxy-sources/` (ZERO imports from NestJS, TypeORM, `provider-proxies`).

`spys-one.types.ts`:
```ts
export interface SpysOneProxyRow {
  host: string;
  port: number;
  protocol: 'socks5' | 'http' | 'https';
  country: string;
  org: string;
  anonymity: string;
  hostname: string;
  latency: number; // seconds
  uptime: number; // percent
  checkedAt: Date | null;
  lastCheckOk: boolean;
}
export interface SpysOneParseResult {
  rows: SpysOneProxyRow[];
  skippedUnsupported: number;
  skippedInvalid: number;
}
```

`spys-one.parser.ts`: export `class SpysOneHtmlParser { parse(html: string): SpysOneParseResult }` plus exported pure helper `decodeSpysOneTokens(html: string): Map<string, number>` and `decodeSpysOnePort(expr: string, tokens: Map<string, number>): number | null`.
- Extract pack script with `/eval\(function\(p,r,o,x,y,s\)\{[\s\S]*?\}\('([^']*)',(\d+),(\d+),'([^']*)'\.split\('\\u005e'\),0,\{\}\)\)/`. Unpack loop mirroring packer (`y` base-r with >35 → `char+29`, `s[y(o)] = x[o] || y(o)`, replace `\b<var>\b`). Guard sizes (e.g. `p.length < 100000`, `r <= 1000`, `words.length <= 10000`) to avoid pathological input.
- Parse unpacked `p` statements sequentially with `/([A-Za-z0-9_]+)=([A-Za-z0-9_]+)\^([A-Za-z0-9_]+)|([A-Za-z0-9_]+)=(\d+)/g`; XOR only resolved map entries; skip unresolved.
- Row regex `/<tr class=spy1(?:xx|x)\b[^>]*>([\s\S]*?)<\/tr>/g`; split `<td[^>]*>([\s\S]*?)<\/td>`; require 9 cells.
- IP from cell 0 stripped of `<script...>`; port from `document.write(":"+(A^B)+...)` expression; validate IPv4 (`/^\d{1,3}(\.\d{1,3}){3}$/`, octets ≤ 255) and port 1..65535; invalid → `skippedInvalid++`.
- Protocol: strip tags from cell 1; `/SOCKS4/i` → `skippedUnsupported++`; `/SOCKS5/i` → `socks5`; `/HTTP/i` and `/<font[^>]*>\s*S\s*<\/font>/i` on raw cell 1 → `https`; `/HTTP/i` → `http`; else `skippedUnsupported++`.
- ORG from cell 4 `/<font[^>]*>\s*\(([^)]+)\)\s*<\/font>/` or `/\(([^)]+)\)/` on stripped text; fallback hostname text then `'Unknown'`. Anonymity stripped cell 2. Country `/^\s*([A-Z]{2})\b/` on stripped cell 3.
- Latency `parseFloat` stripped cell 5; uptime `/(\d+(?:\.\d+)?)%/` cell 7; checkedAt from `/(\d{1,2})-([a-z]{3})-(\d{4})\s+(\d{2}):(\d{2})/i` cell 8 → `new Date(`${year}-${mon}-${day}T${hh}:${mm}:00+03:00`)` (month map jan..dec), `null` if unparseable. `lastCheckOk = uptime > 0 && latency > 0`.
- Never throw on malformed HTML: catch top-level unpack errors → empty tokens → all rows skippedInvalid.

`spys-one.client.ts`: `@Injectable() export class SpysOneClient` (NestJS DI allowed here, isolated from parser):
- `static readonly SPYS_ONE_URL_TEMPLATE = 'https://spys.one/free-proxy-list/{CODE}/';`
- `static readonly FORM_BODY = 'xx00=&xpp=0&xf1=0&xf2=0&xf4=0&xf5=0';` (`xpp=0`, 30 rows, fast; `xpp=5` timed out in live testing).
- `static readonly TIMEOUT_MS = 30000;`
- `fetchHtml(countryCode: string): Promise<string | null>`: validate `/^[A-Z]{2}$/` (throw `Error('Invalid country code ...')` on bad input to guard URL interpolation); POST with `axios.post(url, FORM_BODY, { proxy: false, timeout: 30000, headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0' }, maxBodyLength: 2 * 1024 * 1024, maxContentLength: 2 * 1024 * 1024 })`; log and return `null` on error.

`index.ts` barrel exports parser/types/client; `proxy-sources.module.ts` provides/exports `SpysOneClient` (parser imported directly as pure class).

Tests (`spys-one.parser.spec.ts`): embed compact fixture HTML with real pack script (from live 30-row sample, simplified to ~5 tokens) + 5+ rows: SOCKS5 port 1080, HTTPS (`HTTP`+`S`) port 3128, HTTP port 8080, SOCKS4, malformed row; assert exact parsed values including ORG, country, uptime, latency, checkedAt, `lastCheckOk`, skip counts; test token independence (different packed tokens per fixture); test garbage HTML yields 0 rows and no throw. `spys-one.client.spec.ts`: mock axios.post, assert URL/body/headers/timeout/`proxy:false`, invalid country rejection, error returns null.

### Task 3: Provider sync adapter + wire into providers/cron

Files: `org-aliases.ts`, `spys-one-sync.service.ts`, `spys-one-sync.service.spec.ts`, `provider-proxies.module.ts`, `providers.service.ts`, `providers.controller.ts`, `provider-sync.cron.ts`, specs.

`org-aliases.ts`: `export const SPYS_ONE_ORG_ALIASES: Record<string, string>` mapping lowercased ORG keywords → existing ASN slug (e.g. `mts`, `мтс`, `mobile teleSystems` → `as8359`; `megafon`, `мегафон` → `as31133`; `beeline`, `билайн`, `вымпелком` → `as3216`; `rostelecom`, `ростелеком` → `as12389`; `t2`, `tele2`, `теле2` → `as47764`; ` Tattelecom`/`таттелеком` → `as15976` etc.). Export `resolveOrgAliasSlug(org: string): string | null` — exact normalized match first, then substring keyword match on lowercased ORG, ordered longest keyword first to avoid `t2` matching arbitrary strings.

`SpysOneSyncService` (mirroring `GeoNodeSyncService`):
- Constructor injects `@InjectRepository(ProviderProxy)`, `@InjectRepository(ProviderProxyEndpoint)`, `SpysOneClient`, `SettingsService`.
- `async syncAll(): Promise<SpysOneSyncResult>` where `SpysOneSyncResult = { providers: number; endpoints: number; skippedUnsupported: number; skippedInvalid: number; }`.
  - Read settings; if `!settings?.spysOneEnabled` return zeros (still gated in cron, but manual sync can be enabled explicitly).
  - Parse `spysOneCountries` split(',').map(trim).filter(uppercase 2-letter); for each country `client.fetchHtml(code)` → `parser.parse(html)` aggregate rows and counts. Catch per-country fetch errors in client (returns null) — never abort other countries or GeoNode.
  - For each row: identity = `resolveOrgAliasSlug(row.org)` if alias matched → existing provider with that slug (only if found; do not create ASN provider from alias), else slug `org-${normalizeOrg(row.org)}` (`normalizeOrg`: lowercase, transliterate Cyrillic→Latin or fallback hash, replace non `[a-z0-9]` with `-`, trim, max 40 chars, fallback `'unknown'`), `asn: 'UNKNOWN'`, `name: isp = row.org`, `enabled: true`.
  - Upsert endpoint `(providerId, protocol, host, port)` with `configUri: null`, `priority: 0`, `enabled: true`, health fields from row: `lastCheckedAt: row.checkedAt ?? new Date()`, `lastCheckOk: row.lastCheckOk`, `healthLatencyMs: row.latency > 0 ? Math.round(row.latency * 1000) : null`. Skip when existing `configUri !== null`; dedup with `processed: Set<string>` keyed `${provider.id}|${protocol}|${host}|${port}`; map Postgres `23505` gracefully (same pattern as `GeoNodeSyncService`).
- `async syncProvider(provider: ProviderProxy): Promise<SpysOneSyncResult>`: fetch configured countries, filter rows whose alias OR `org-` slug equals `provider.slug` (for ASN providers also check `resolveOrgAliasSlug(row.org) === provider.slug`), upsert endpoints only for that provider.

`ProvidersService`:
- Inject `SpysOneSyncService`.
- `syncAll()`: run `geoNodeSyncService.syncAll()` and (if `spysOneEnabled`) `spysOneSyncService.syncAll()` with independent try/catch per source so one failure never blocks the other. Return combined `{ providers, endpoints, skippedSocks4, skippedUnsupported, skippedInvalid }` (sums; keep existing `providers`/`endpoints`/`skippedSocks4` keys for UI compatibility).
- `syncProvider(idOrSlug)`: run GeoNode `syncProvider` and spys.one `syncProvider` (when enabled), combine `{ endpoints, skippedSocks4, skippedUnsupported, skippedInvalid }`.

`ProvidersController`: update Swagger summaries to mention GeoNode + spys.one.

`ProviderSyncCronService`: inject `SpysOneSyncService`; if `spysOneEnabled`, call syncAll under same gate with independent error logging; keep `geoNodeSync.syncAll()` first and non-blocking. Update `provider-sync.cron.spec.ts` harness for new constructor arg and add `spysOneEnabled=false` skip test + combined run test.

`provider-proxies.module.ts`: import `ProxySourcesModule`, register `SpysOneSyncService`.

Tests (`spys-one-sync.service.spec.ts`): harness with mocked repos (copy `geonode-sync.service.spec.ts` style), mocked `SpysOneClient`, settings. Verify: alias maps to existing ASN provider without creating new provider; unmatched ORG creates `org-*` provider with `asn: 'UNKNOWN'`; endpoint upsert updates health; `configUri !== null` guard; dedup across repeated rows/countries; `spysOneEnabled=false` yields zeros; `syncProvider` filters correctly.

### Task 4: Settings UI + docs + verification

- `frontend/src/pages/SettingsPage.tsx`: add `spysOneEnabled: boolean`, `spysOneCountries: string` to `ScannerSettings` interface, form state, load/save payload, controls (Switch for enabled, Input for comma-separated country codes), help text. Run `pnpm --dir frontend build`.
- `AGENTS.md`: document `proxy-sources/` module, `spysOneEnabled`/`spysOneCountries`, combined sync semantics, xpp=0 rationale.
- `PLAN.md`: note spys.one source and parser reuse.
- Validation: `pnpm --dir backend test`, `pnpm --dir backend build`, `pnpm --dir frontend build`; manual `PUT /api/settings` + `POST /api/providers/sync` check (if remote DB reachable).

## Risks / Constraints
- Prod DB `DB_SYNCHRONIZE=false`: migration mandatory; `spysOneEnabled` defaults false so no behavior change until opted in.
- `provider_proxies.asn` is `NOT NULL`: ORG providers use `'UNKNOWN'`.
- ORG alias mapping is best-effort; mis-mapping risk mitigated by alias keyword ordering and `enabled: true` matching GeoNode (documented in AGENTS.md).
- `xpp=0` (30 rows/country) instead of spec's `xpp=5` (500) due to repeated timeouts; configurable later if needed.
- No `eval` on HTML; deterministic unpacker only.
