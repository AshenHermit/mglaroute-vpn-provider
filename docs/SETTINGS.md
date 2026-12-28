# Настройки сервера

Все настройки хранятся в единственной строке `scanner_settings` (`id='singleton'`) и доступны через `GET /api/settings` и `PUT /api/settings` (Bearer JWT). В панели — страница **Settings**.

## Сканирование серверов

| Параметр | По умолчанию | Ограничения | Описание |
| --- | --- | --- | --- |
| `enabled` | `true` | boolean | Включить автоматическое сканирование по крону. Ручной `POST /api/scanner/run` работает независимо. |
| `intervalSeconds` | `300` | ≥ 1 | Крон тикает каждую минуту, но запуск происходит только если прошло не меньше `intervalSeconds` с последнего запуска. |
| `concurrency` | `10` | ≥ 1 | Число профилей, проверяемых параллельно в пуле воркеров. |
| `timeoutMs` | `5000` | ≥ 1 | Таймаут отдельной проверки сервера (xray delay probe). |
| `scanTimeoutSeconds` | `1800` | 60–86400 | Жёсткий таймаут всего запуска сканера. |
| `maxProfilesPerScan` | `500` | 1–10000 | Сколько профилей обрабатывается за один запуск. Курсор `profileScanCursor` сохраняется между запусками, чтобы обойти весь пул по частям. |
| `latencyThresholdMs` | `5000` | ≥ 0 | Хранится для совместимости с API/UI; сканером не используется. |

## Проверка онлайн-сервисов

| Параметр | По умолчанию | Ограничения | Описание |
| --- | --- | --- | --- |
| `serviceCheckExpirationSeconds` | `3600` | ≥ 1 | Срок годности результатов проверки сервисов. При истечении (или изменении набора/настроек URL) сервисы перепроверяются. Также задаёт окно свежести для `serviceDelays` провайдеров. |
| `serviceProbeDeepEnabled` | `true` | boolean | Глобальное включение deep-probe: чтение тела ответа, а не только статуса. Индивидуальные URL могут включить/выключить его в настройках сервиса. |
| `serviceProbeBodyBytes` | `32768` | 0–1048576 | Минимальное число байт тела ответа, которое нужно прочитать на каждый тестовый URL (если у URL не задано своё значение). `0` — проверять только статус. |
| `serviceSuccessStatusCodes` | `''` | строка | Разделённые запятыми коды 100–599, считающиеся успехом. Пустая строка — любой 2xx. |

Сервис считается доступным только если **все** его тестовые URL прошли проверку через тот же прокси-сеанс xray. Пустой список URL никогда не даёт `reachable`.

## AnyCast

| Параметр | По умолчанию | Ограничения | Описание |
| --- | --- | --- | --- |
| `anycastThreshold` | `0.5` | число | Порог уверенности для флага AnyCast в `/api/servers` и `/api/feed`. Сам score (0..1, доля успешных проверок за последние 10Fresh-проверок) хранится в `profiles.anycastWindow`. |
| `anycastMinSamples` | `3` | ≥ 1 | Хранится для совместимости с API/UI; scoring-алгоритмом не используется. |

## Провайдеры и источники прокси

| Параметр | По умолчанию | Ограничения | Описание |
| --- | --- | --- | --- |
| `geonodeSyncIntervalSeconds` | `3600` | ≥ 60 | Общий интервал автоматической синхронизации источников прокси (GeoNode + spys.one). Название сохранено для совместимости API/БД. Крон тикает каждую минуту, но синхронизация запускается только после истечения интервала. |
| `providerResultExpirationSeconds` | `900` | ≥ 60 | Окно свежести результатов провайдер-скана. При запросе с `provider=<id-or-slug>` учитываются только строки `reachable=true` не старше этого интервала; без свежих результатов сервер не попадает в выдачу (fallback на прямой скан нет). |
| `geonodeEnabled` | `true` | boolean | Включить источник proxylist.geonode.com в кроне, `POST /api/providers/sync` и `POST /api/providers/:id/refresh`. При `false` запросы к GeoNode не выполняются; ранее созданные провайдеры и эндпоинты не удаляются. |
| `geonodeCountries` | `'RU'` | `''` или `RU,DE,US` (ISO-2, заглавные) | Страны для выгрузки из GeoNode; по одной странице на страну. Пустая строка убирает параметр `country=` (все countries). |
| `geonodeLimit` | `500` | целое `1..500` | Параметр `limit` запроса к GeoNode API (строк на страну; max API = 500). |
| `spysOneEnabled` | `false` | boolean | Включить дополнительный источник spys.one. По умолчанию выключен. |
| `spysOneCountries` | `'RU'` | `''` или `RU,DE,US` (ISO-2, заглавные) | Список стран для выгрузки с spys.one. Пустая строка отключает все страны. SOCKS4 пропускается, `HTTP S` мапится в `https`. |
| `spysOneXpp` | `0` | целое `0..5` | Размер страницы spys.one: `0` = 30 строк, `1` = 100, `2` = 200, `3` = 300, `4` = 400, `5` = 500 на страну. Таймаут запроса 30с; при больших значениях spys.one часто не успевает ответить (на live-тесте `xpp=5` стабильно таймаутил), поэтому по умолчанию `0`. |

### Выбор источников и подключение spys.one

1. Источники включаются независимо: `geonodeEnabled` (по умолчанию `true`) и `spysOneEnabled` (по умолчанию `false`). При обоих `false` автоматическая синхронизация не выполняет HTTP-запросов; ручные эндпоинты продолжают работать.
2. Для GeoNode задайте `geonodeCountries` (пусто = все страны) и `geonodeLimit` (1..500). Для spys.one задайте `spysOneCountries` и `spysOneXpp`.
3. Вызвать `POST /api/providers/sync` вручную или дождаться крона (`geonodeSyncIntervalSeconds`). Для одного провайдера — `POST /api/providers/:id/refresh`.
4. ORG из таблицы spys.one по алиасам (`MTS`→`as8359`, `Megafon`→`as31133`, `Beeline`→`as3216`, `Rostelecom`→`as12389`, `T2`→`as47764`, `Tattelecom`→`as15976`) привязывается к существующему ASN-провайдеру. Несовпавшие ORG создают провайдера `org-<slug>` с `asn='UNKNOWN'`, `enabled=true`. Ручные эндпоинты с `configUri` не перезаписываются. Ошибки GeoNode и spys.one изолированы (и по странам внутри GeoNode).

Миграция: `1766800000000-ProxySourceSelection` добавляет `geonodeEnabled`, `geonodeCountries`, `geonodeLimit` (`ADD COLUMN IF NOT EXISTS`), не затрагивает существующие данные.

## Переменные окружения

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `PORT` | `3000` | Порт backend API (префикс `/api`, Swagger `/api/docs`). |
| `FRONTEND_URL` | — | Точный origin панели для CORS в NestJS (например `https://admin.mglaroute.ashen-hermit.space`). |
| `JWT_SECRET` | — | Секрет подписи JWT; обязателен в проде. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | — | Подключение к PostgreSQL 16. |
| `DB_SYNCHRONIZE` | `false` | Только для разработки; в проде обязательно `false`, схема через миграции. |
| `DB_LOGGING` | `false` | Логирование SQL TypeORM. |
| `DB_SSL` | `false` | SSL для PostgreSQL. |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB` | — | Подключение к Redis 7. |
| `COMMON_DOMAIN`, `PANEL_SUBDOMAIN`, `BACKEND_SUBDOMAIN` | — | Домены для деплоя и Caddy. |
| `CADDY_PORT` | `8080` | Порт Caddy (host-based routing, TLS terminates upstream). |
| `FRONTEND_PORT`, `BACKEND_PORT` | — | Порты сервисов в docker-compose. |

## Связанные эндпоинты

- `GET /api/settings`, `PUT /api/settings` — чтение/изменение настроек.
- `POST /api/scanner/run`, `GET /api/scanner/status` — ручной запуск и статус сканера.
- `POST /api/providers/sync`, `POST /api/providers/:id/refresh` — синхронизация провайдеров из GeoNode + spys.one; ответ содержит `providers`, `endpoints`, `skippedSocks4`, `skippedUnsupported`, `skippedInvalid`.
