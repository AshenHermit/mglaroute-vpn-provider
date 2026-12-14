# Server checks: identical online-services settings + deep-probe, per-service delay in feed sort

Branch: `feature/improve-server-checks-deep-probe`

## Backlog Ready Spec

### Verdict
READY WITH RISKS

### Source
Request (verbatim intent):
- «добиться похожего тестирования серверов как сейчас это сделано в `mglaroute-vpn-client`»
- «добавить идентичную настройку сервисов, и deep-probe»
- «хранить delay для каждого сервиса, и в feed при сортировке учитывать delay указанных сервисов»

Related code:
- Client (reference, read-only): `D:\Users\hermit\vpn\mglaroute-vpn-client\apps\desktop\src-tauri\src\probe\{service_urls,service_check,delay,cycle}.rs`, `service_profiles.rs`, `storage\{schema.sql,models.rs,repos.rs}`, `commands\{service_profile,settings,probe}.rs`, `apps\desktop\src\features\{service-profile-editor,settings-form}\`, design doc `docs\superpowers\specs\2026-12-09-service-body-deep-probe-design.md`.
- Server (target): `backend\src\online-services\`, `backend\src\scanner\{service-check,service-fingerprint,xray-delay,scanner,anycast,latency}.service.ts`, `backend\src\query\server-filter.ts`, `backend\src\feed\`, `backend\src\settings\`, `frontend\src\pages\{OnlineServicesPage,ServersPage,SettingsPage}.tsx`, `frontend\src\components\FeedLinkPanel.tsx`.

### User Outcome
Admin configures online services exactly as in client (per-URL `deepProbe` / body-bytes / success-codes, plus global deep-probe settings). Scanner stores, per profile×service, reachable flag + measured delay + failure code. Public feed, when caller filters by `services=…`, orders servers by median delay of exactly those services (fastest first by default), instead of ignoring service delays.

### Problem
Current server vs client gaps (verified in code):

| Area | Client (target) | Server (now) |
|---|---|---|
| `testUrls` | Rich objects `{url, deepProbe, customBytes, bodyBytes, customSuccessCodes, successCodes}`; legacy `string[]` decoded to rich defaults | `text[]` flat URL strings only (`online-service.entity.ts`) |
| Deep-probe | Status check **+ stream ≥ bodyBytes** (default 32768), early exit; resolution global/per-URL/custom in `resolve_service_urls` | Status 2xx at headers only (`service-check.service.ts`) |
| Accepted codes | Per-URL custom or global `service_success_status_codes`; parse comma list, keep `100..=599` deduped, invalid dropped; empty ⇒ any 2xx | Hardcoded `200<=status<300` |
| Per-service delay | Stored: `profile_service_results.latency_ms` = wall time of whole service check; + `failure_code,message,checked_at` | Not stored. Only binary `profiles.serviceIds` (reachable IDs) + `servicesCheckedAt`. `scan_history.latencyMs` is the ping latency copied to every row |
| Failure detail | `request_failed\|http_status\|body_too_short\|timeout` (+ infra `core_error`) | None persisted (`ScanHistory.error` never set) |
| Services in probe | Sequential per profile; URLs within a service parallel (`join_all`); per-URL timeout `test_timeout_ms` wraps send+status+body | All URLs of all services flattened, parallel |
| Feed sort w/ services filter | n/a (client local sort: `passes_all DESC, latency ASC` over median ping+service pool) | `services[]` only filters (`serviceIds @> …`); sort stays `lastLatencyMs` (ping) — service delay ignored |
| Validation | URL must be `https://` + parseable; non-empty list; `customBytes ⇒ bodyBytes` required; bytes clamped `0..1048576` | `@IsUrl(each)` (allows http); empty list allowed (never reachable) |

Not gaps (already at parity, do not redo): seeds YouTube/Discord/Google, xray spawn + `generate_204` ping (2 samples 100 ms apart, min kept server-side vs median client — ping semantics out of scope), concurrency worker pool, `intervalSeconds` cron gating, anycast window/fingerprint reset, `proxy:false`/explicit-proxy-only.

### Scope
In:
- Rich `ServiceTestUrl` model on server entity + DTOs + frontend editor, with legacy `string[]` decode (client-compatible defaults).
- Global deep-probe settings (`scanner_settings`): `serviceProbeDeepEnabled` (default `true`), `serviceProbeBodyBytes` (default `32768`, clamp `0..1048576`), `serviceSuccessStatusCodes` (default `""`). Settings API DTO + Settings page fields.
- Deep-probe execution in `service-check.service.ts` mirroring client `resolve_service_urls` + `check_service_profile`.
- New table `profile_service_results` (one latest row per profile×service); scanner upserts on every fresh service check.
- Fingerprint covers resolved probe params (URL + effective bodyBytes + effective codes), so param changes invalidate stored results.
- Feed sort: `services` present + `sort=latency_asc|latency_desc` ⇒ median delay of the requested services. `serviceDelays` map added to feed JSON rows (and, additively, to `GET /api/servers` rows).
- Tests (backend Jest; frontend has no test runner today — see Risks).

Out:
- Client selections/failover/sort_index, `median_probe_latency` mixed ping+service pool, ping min→median change, current-server probing, probe event stream.
- `GET /api/servers` sort semantics (unchanged; only additive `serviceDelays` field).
- Anycast formula/window, `anycastMinSamples`/`latencyThresholdMs` dead settings, `delayMode` not-a-column quirk, `ReachabilityService` dead code, `POST /subscriptions/:id/fetch` parse gap.
- Migrations framework (repo has none; see Risks for the one-off conversion).
- Region/country detection (out per `PLAN.md`).

### Proposed Implementation Direction

Likely files/modules:
- `backend\src\online-services\online-service.entity.ts` — `testUrls: jsonb` of `ServiceTestUrl`; export interface/type from a shared spot (e.g. `online-services\service-test-url.type.ts` or entity file).
- `backend\src\online-services\dto\create-online-service.dto.ts` (+ update via `PartialType`) — nested DTO `ServiceTestUrlDto` with class-validator; accept legacy strings too, normalize before save.
- `backend\src\online-services\online-services.service.ts` — seed defaults as rich objects; normalize-on-read/write helper `decodeTestUrls`/`canonicalTestUrlsJson` (port of client `service_profiles.rs:48,77`).
- `backend\src\settings\{settings.entity,dto\update-settings.dto,settings.service}.ts` — 3 new columns/fields with defaults above; validate `serviceProbeBodyBytes` range.
- `backend\src\scanner\service-check.service.ts` — `resolveServiceUrls(entries, settings)`, `parseStatusCodes(raw)`, `checkServiceProfile(entries, proxy, timeoutMs)` returning `{reachable, latencyMs, failureCode, message}` per service; services iterated sequentially by scanner, URLs within service parallel.
- `backend\src\scanner\scanner.service.ts` — per-service sequential loop replaces flattened URL check; upsert result rows; `scan_history.error = failureCode` for failed URLs (latency column keeps current ping-latency semantics).
- `backend\src\scanner\profile-service-result.entity.ts` (new) + registration in `scanner.module.ts` (or `profiles` module — pick scanner, it owns writes).
- `backend\src\scanner\service-fingerprint.ts` — hash resolved entries (url, bodyBytes, codes) per service id, sorted; keep format change explicit — old fingerprints simply never match, forcing one recheck (acceptable, same as URL-change today).
- `backend\src\query\server-filter.ts` — extend `applyServerSort(qb, sort, services?)`: when `services?.length` and sort is `latency_asc|latency_desc`, order by median subquery (below), `NULLS LAST` for asc; desc = median desc nulls last. Other sorts unchanged.
- `backend\src\feed\feed.service.ts` — pass `services` into sort; JSON rows gain `serviceDelays: Record<serviceId, number|null>`; subscription format unchanged.
- `backend\src\query\query.service.ts` — additive `serviceDelays` per row (single query joining `profile_service_results`, no N+1).
- `frontend\src\pages\OnlineServicesPage.tsx` — per-URL rows: URL input, `deepProbe` switch, `customBytes` switch + bytes number (seeded from global default), `customSuccessCodes` switch + codes text. Port draft helpers from client `service-test-urls.ts` (`makeServiceTestUrlDraft` etc.) as plain TS functions; no new deps.
- `frontend\src\pages\SettingsPage.tsx` — 3 new fields (switch + number + text), following `service-probe-fields.ts` patch semantics.
- `frontend\src\pages\ServersPage.tsx` — optionally render delay next to service chip when present (small, additive); not required for feed acceptance.
- `AGENTS.md`, `PLAN.md` — update invariants (testUrls shape, new table, feed sort) in same change.

Implementation notes (client-identical semantics):
1. `ServiceTestUrl = {url: string, deepProbe?: boolean = true, customBytes?: boolean = false, bodyBytes?: number|null, customSuccessCodes?: boolean = false, successCodes?: string|null}`.
2. Canonicalize on store: clamp `bodyBytes` to `0..1048576`; drop `bodyBytes` when `!customBytes`; drop `successCodes` when `!customSuccessCodes` (client `canonical_test_urls_json`).
3. Validation (create/update): list non-empty; every `url` parses and starts with `https://` (http rejected, matches client); `customBytes ⇒ bodyBytes != null`. Legacy string entries bypass richness checks after URL check.
4. `resolveServiceUrls(entries, settings)` per entry:
   - effective `bodyBytes = 0` if `!settings.serviceProbeDeepEnabled || entry.deepProbe === false`; else `entry.customBytes ? (entry.bodyBytes ?? settings.serviceProbeBodyBytes) : settings.serviceProbeBodyBytes`; clamp `0..1048576`.
   - effective codes: `parseStatusCodes(entry.customSuccessCodes ? entry.successCodes : settings.serviceSuccessStatusCodes)`; `parseStatusCodes`: split `,`, trim, keep integers `100..=599`, dedupe; empty ⇒ `[]` meaning any 2xx. No ranges/`2xx` tokens.
5. `checkServiceProfile(urls, proxy, timeoutMs)`:
   - empty list ⇒ `{reachable:false, failureCode:'empty_urls'}` (never reachable — same as today).
   - URLs parallel; each wrapped in `timeoutMs` covering connect+headers+body.
   - Pass per URL: status accepted (codes list contains, or `[]` ⇒ 2xx) AND, if `bodyBytes>0`, streamed bytes reach `bodyBytes` before stream end (early exit, abort download). Stream end short ⇒ fail `body_too_short`.
   - Failure codes (fixed safe strings, no URL/body/native error text): `timeout`, `http_status`, `body_too_short`, `request_failed`.
   - Service reachable iff ALL URLs pass (unchanged invariant). First failure in URL order determines `failureCode/message`.
   - Service `latencyMs` = wall-clock of whole `checkServiceProfile` (incl. client/proxy setup), only recorded; on failure still record elapsed + code.
6. Session errors: preserve current contract — xray session-class errors (`XraySessionError`, socket-reset family) abort and keep previously stored `serviceIds`/results untouched this scan; only non-session failures write result rows. Infra failure of whole probe (xray won't start after existing retries) writes **nothing** (differs from client's `core_error` rows — deliberate: server keeps last-known-good, existing scanner invariant).
7. Writes only on fresh check (existing due-gate: `!servicesCheckedAt || fingerprint mismatch || elapsed >= serviceCheckExpirationSeconds`). Not-due/TCP-only/delay-null paths: result rows and `serviceIds` untouched.
8. `profiles.serviceIds` derivation unchanged (IDs of services where all URLs passed), now computed from per-service outcomes; `anycast` observation inputs unchanged (`reachableCount`, `expectedCount` = enabled services with non-empty resolved URL lists).
9. New table:
   ```sql
   profile_service_results(
     profile_id uuid FK profiles ON DELETE CASCADE,
     service_profile_id uuid FK online_services ON DELETE CASCADE,
     reachable boolean NOT NULL DEFAULT false,
     latency_ms integer NULL,
     failure_code varchar NULL,
     message varchar NULL,
     checked_at timestamptz NOT NULL,
     PRIMARY KEY (profile_id, service_profile_id))
   ```
   `checked_at` set to scan time of the fresh check. Upsert on fresh check for every enabled service (reachable or not).
10. Feed median sort SQL shape (Postgres ≥14 `percentile_cont`):
    ```sql
    (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms)
       FROM profile_service_results r
      WHERE r.profile_id = profile.id AND r.reachable
        AND r.service_profile_id IN (:...services)) AS svc_median
    ORDER BY svc_median ASC NULLS LAST, profile.lastLatencyMs ASC NULLS LAST, profile.id ASC
    ```
    `latency_desc`: `svc_median DESC NULLS LAST`, same tiebreakers. Applies only when `services` non-empty; with no services, existing `lastLatencyMs` order untouched. No secondary change to `/servers` ordering.
11. `serviceDelays` in rows: `{[serviceId]: latencyMs|null}` for every service that has a result row for the profile (reachable or not — value is measured latency; consumers filter). Feed JSON only; subscription format unchanged.

Reuse existing code:
- `service-fingerprint.ts` structure (sha256 over sorted `id:…` entries) — extend payload, keep signature.
- `XrayDelayService.probeDelay` session handling + `XraySessionError` classification in `service-check.service.ts` — reuse, do not duplicate.
- `server-filter.ts` shared helper for both `/servers` and `/feed` — extend once.
- Client reference implementations named above (port logic, not code).

### Acceptance Criteria
- [ ] Online service create/update accepts rich `testUrls` objects and legacy strings; GET returns rich objects with defaults (`deepProbe=true`, customs false); stored JSON is canonical (clamped/dropped fields per note 2).
- [ ] Creating/updating with an `http://` URL, empty list, or `customBytes` without `bodyBytes` is rejected (400 envelope).
- [ ] Legacy rows seeded as `string[]` from before the change decode to rich entries and probe as deep-probe with global bytes (no manual data fix by admin).
- [ ] Settings API exposes `serviceProbeDeepEnabled/serviceProbeBodyBytes/serviceSuccessStatusCodes` with defaults `true/32768/""`; out-of-range bodyBytes rejected or clamped consistently in DTO+UI (pick DTO reject, UI clamp — match client UI clamp + server DTO validation used elsewhere).
- [ ] Deep-probe: with `bodyBytes>0`, a URL returning accepted status but short body ⇒ service unreachable, stored `failure_code='body_too_short'`; body ≥ required ⇒ reachable; stream stops early (no full download beyond threshold — assert via mock stream byte counter).
- [ ] Global `serviceProbeDeepEnabled=false` or per-URL `deepProbe=false` ⇒ status-only pass at required body 0.
- [ ] Custom success codes: configured list (e.g. `200,204,301`) accepts those, rejects other 2xx; empty ⇒ any 2xx; invalid tokens (`abc`, `99`, `600`, `2xx`) ignored.
- [ ] Fresh scan upserts one `profile_service_results` row per enabled service per scanned profile: `reachable`, `latency_ms` (service wall time), `failure_code/message` on failure, `checked_at` = scan time; not-due rescan within `serviceCheckExpirationSeconds` leaves rows untouched; TCP-only path leaves rows untouched.
- [ ] Changing a URL, `bodyBytes`, or codes (or toggling deep-probe globally) changes fingerprint ⇒ next scan rechecks even inside expiration window.
- [ ] `profiles.serviceIds`, anycast score/window, feed `services` filter behave exactly as before for the same outcomes.
- [ ] Feed: `GET /api/feed?format=json&services=<ids>&sort=latency_asc` orders by median `latency_ms` over reachable results of exactly the requested services (nulls last, tiebreak ping latency then id); excluding an id via different `services=` changes order accordingly; `latency_desc` reverses median; no `services` ⇒ today's ping order; subscription format still sorted same way (links only).
- [ ] Feed JSON + `/api/servers` rows include `serviceDelays` map; subscription-format feed byte-identical shape to today.
- [ ] Frontend: OnlineServices editor edits all rich fields per URL and round-trips; Settings page edits the 3 global fields; values persist across reload (via API).
- [ ] Docs updated: `AGENTS.md` (data/invariants + known gaps), `PLAN.md` if it describes scanner/feed.

### Validation
Automated (backend, existing Jest setup — `cd backend && pnpm test`):
- `service-check.service.spec.ts`: status-only pass; short-body fail (`body_too_short`); exact-bytes pass; stalled body ⇒ timeout; empty urls ⇒ `empty_urls`; custom codes accept/reject; invalid code tokens dropped; per-URL timeout covers body phase; failure-code priority = first failing URL.
- `service-urls` resolution unit tests (new spec or extend above): global off ⇒ 0; per-URL off ⇒ 0; custom bytes wins; no-custom ⇒ global; clamp `>1048576`.
- `service-fingerprint.spec.ts`: equality/inequality across url/bodyBytes/codes/deep changes; order-insensitivity.
- DTO validation specs (`online-services` has none today — add minimal): http rejected, empty rejected, legacy strings normalized, canonical drop/clamp.
- Scanner spec: fresh check writes result rows + `serviceIds`; not-due path writes nothing; session error keeps old rows; `ScanHistory.error` set on failure.
- `server-filter.spec.ts` + `feed.service.spec.ts`: median ordering with mocked/seeded result rows (asc, desc, nulls-last, tiebreak, services-subset changes order, no-services unchanged); `serviceDelays` present in JSON rows.
- Full suite `pnpm test` green; `pnpm build` (nest build) green.

Manual:
- `docker-compose up -d` (db/redis) + `pnpm dev`; create service with deep URL (e.g. `https://www.google.com` bodyBytes 32768), run scan (`POST /api/scanner/run`), inspect `profile_service_results` + `GET /api/servers` chips.
- `GET /api/feed?format=json&services=<YouTube id>&sort=latency_asc` vs `sort=latency_desc` — order flips; subscription link from `FeedLinkPanel` with services+sort produces same ordering of links.

### Risks And Dependencies
- **Schema change under `synchronize` (main risk):** `testUrls text[] → jsonb` is not a safe auto-alter across existing prod data. `DB_SYNCHRONIZE=true` may fail or drop/recreate the column depending on TypeORM/Postgres version. Implementation must include an idempotent pre-sync conversion (executed before/at DataSource init): if column type is `text`/array, `ALTER … TYPE jsonb USING (jsonb_build_array(...))` mapping each legacy string to `{"url":…,"deepProbe":true}`; no-op when already jsonb. Test against a DB seeded with `text[]` rows. New table `profile_service_results` syncs cleanly.
- Streaming body read through axios proxy: must use `responseType:'stream'` with abort on threshold/timeout; ensure socket release on early abort so xray session reuse for next service isn't poisoned (existing session-error classification must still catch aborts caused by proxy, but **not** our intentional early-exit aborts — distinguish via AbortController reason/flag).
- Median in SQL needs `percentile_cont` (PG14+ in compose `postgres:16` — fine); ensure parameter binding for service id list (no string interpolation).
- Frontend has no test runner (`frontend/package.json` has no `test` script) — editor logic ported from client arrives untested-by-suite; keep helpers pure and mirror client `service-test-urls.ts` shapes for a later runner add.
- Fingerprint format change forces one full service recheck fleet-wide on deploy (bounded by expiration anyway) — acceptable, note in deploy.
- Client/server `testUrls` wire shapes now match if a future client imports server feed services — contracts package (`packages\contracts`) is client-side only; no change needed there in this repo.

### Open Questions
- None blocking. (Decided with requester: median-of-requested-services for feed sort; dedicated `profile_service_results` table; rich `testUrls` with legacy decode.)

### GitHub Issue Body
Title: `Scanner: client-identical service deep-probe, per-service delay storage, feed sort by service delay`

Body: use Scope/Acceptance/Validation above verbatim; link client reference paths.
