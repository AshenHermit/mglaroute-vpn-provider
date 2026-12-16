import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Idempotent baseline for the pre-migration (TypeORM `synchronize`) schema.
 *
 * On a fresh database it creates every table/index/FK. On an existing
 * production database created by `synchronize` it only adds what is missing
 * (settings deep-probe columns, provider sync/freshness columns, `profile_service_results`, and converts
 * `online_services.testUrls` from `text[]` to rich `jsonb`). Existing data is
 * never dropped or rewritten except for that `testUrls` type conversion.
 */
export class BaselineSchema1765500000000 implements MigrationInterface {
  name = 'BaselineSchema1765500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE subscriptions_status_enum AS ENUM ('active', 'inactive', 'error');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE profiles_protocol_enum AS ENUM ('vmess', 'vless', 'ss', 'trojan');
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS users (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "username" character varying NOT NULL,
        "passwordHash" character varying NOT NULL,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_users" PRIMARY KEY ("id")
      );
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_username" ON users ("username");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "url" text NOT NULL,
        "status" subscriptions_status_enum NOT NULL DEFAULT 'active',
        "lastError" text,
        "lastFetchedAt" TIMESTAMP,
        "serverCount" integer NOT NULL DEFAULT 0,
        "enabled" boolean NOT NULL DEFAULT true,
        "autoUpdateIntervalMinutes" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_subscriptions" PRIMARY KEY ("id")
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS online_services (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "testUrls" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "isEnabled" boolean NOT NULL DEFAULT true,
        "isDefault" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_online_services" PRIMARY KEY ("id")
      );
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_online_services_name" ON online_services ("name");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS scanner_settings (
        "id" character varying NOT NULL,
        "intervalSeconds" integer NOT NULL DEFAULT 300,
        "concurrency" integer NOT NULL DEFAULT 10,
        "timeoutMs" integer NOT NULL DEFAULT 5000,
        "anycastMinSamples" integer NOT NULL DEFAULT 3,
        "anycastThreshold" numeric(3,2) NOT NULL DEFAULT 0.5,
        "enabled" boolean NOT NULL DEFAULT true,
        "latencyThresholdMs" integer NOT NULL DEFAULT 5000,
        "serviceCheckExpirationSeconds" integer NOT NULL DEFAULT 3600,
        "serviceProbeDeepEnabled" boolean NOT NULL DEFAULT true,
        "serviceProbeBodyBytes" integer NOT NULL DEFAULT 32768,
        "serviceSuccessStatusCodes" character varying NOT NULL DEFAULT '',
        "geonodeSyncIntervalSeconds" integer NOT NULL DEFAULT 3600,
        "providerResultExpirationSeconds" integer NOT NULL DEFAULT 900,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_scanner_settings" PRIMARY KEY ("id")
      );
    `);
    // Existing prod rows (possibly created before the deep-probe settings existed).
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceProbeDeepEnabled" boolean NOT NULL DEFAULT true;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceProbeBodyBytes" integer NOT NULL DEFAULT 32768;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceSuccessStatusCodes" character varying NOT NULL DEFAULT '';`);
    // Task 1 provider sync/freshness settings on pre-existing DBs.
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeSyncIntervalSeconds" integer NOT NULL DEFAULT 3600;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "providerResultExpirationSeconds" integer NOT NULL DEFAULT 900;`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS profiles (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "subscriptionId" uuid NOT NULL,
        "serverId" character varying NOT NULL,
        "name" character varying NOT NULL,
        "remarks" text,
        "protocol" profiles_protocol_enum NOT NULL,
        "address" character varying NOT NULL,
        "port" integer NOT NULL,
        "uuid" character varying,
        "password" character varying,
        "alterId" integer,
        "security" character varying,
        "network" character varying,
        "path" character varying,
        "host" character varying,
        "tls" character varying,
        "sni" character varying,
        "alpn" character varying,
        "fingerprint" character varying,
        "flow" character varying,
        "rawConfig" jsonb,
        "lastLatencyMs" integer,
        "lastReachable" boolean,
        "anycastScore" numeric(3,2),
        "anycastSamples" integer NOT NULL DEFAULT 0,
        "anycastWindow" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "present" boolean NOT NULL DEFAULT true,
        "lastScannedAt" TIMESTAMP,
        "serviceIds" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "servicesCheckedAt" TIMESTAMP,
        "servicesFingerprint" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profiles" PRIMARY KEY ("id"),
        CONSTRAINT "FK_profiles_subscription" FOREIGN KEY ("subscriptionId") REFERENCES subscriptions("id") ON DELETE CASCADE
      );
    `);
    const profileColumns: Array<[string, string]> = [
      ['subscriptionId', 'uuid'],
      ['serverId', 'character varying NOT NULL'],
      ['name', 'character varying NOT NULL'],
      ['remarks', 'text'],
      ['address', 'character varying NOT NULL'],
      ['port', 'integer NOT NULL'],
      ['uuid', 'character varying'],
      ['password', 'character varying'],
      ['alterId', 'integer'],
      ['security', 'character varying'],
      ['network', 'character varying'],
      ['path', 'character varying'],
      ['host', 'character varying'],
      ['tls', 'character varying'],
      ['sni', 'character varying'],
      ['alpn', 'character varying'],
      ['fingerprint', 'character varying'],
      ['flow', 'character varying'],
      ['rawConfig', 'jsonb'],
      ['lastLatencyMs', 'integer'],
      ['lastReachable', 'boolean'],
      ['anycastScore', 'numeric(3,2)'],
      ['anycastSamples', 'integer NOT NULL DEFAULT 0'],
      ['anycastWindow', "jsonb NOT NULL DEFAULT '[]'::jsonb"],
      ['present', 'boolean NOT NULL DEFAULT true'],
      ['lastScannedAt', 'TIMESTAMP'],
      ['serviceIds', "jsonb NOT NULL DEFAULT '[]'::jsonb"],
      ['servicesCheckedAt', 'TIMESTAMP'],
      ['servicesFingerprint', 'character varying'],
      ['createdAt', 'TIMESTAMP NOT NULL DEFAULT now()'],
      ['updatedAt', 'TIMESTAMP NOT NULL DEFAULT now()'],
    ];
    for (const [column, type] of profileColumns) {
      await queryRunner.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS "${column}" ${type};`);
    }
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_profiles_subscription_server" ON profiles ("subscriptionId", "serverId");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS scan_history (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "profileId" uuid NOT NULL,
        "onlineServiceId" uuid,
        "latencyMs" integer,
        "reachable" boolean NOT NULL DEFAULT false,
        "error" character varying,
        "resolvedIp" inet,
        "scannedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_scan_history" PRIMARY KEY ("id"),
        CONSTRAINT "FK_scan_history_profile" FOREIGN KEY ("profileId") REFERENCES profiles("id") ON DELETE CASCADE,
        CONSTRAINT "FK_scan_history_service" FOREIGN KEY ("onlineServiceId") REFERENCES online_services("id") ON DELETE SET NULL
      );
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_scan_history_profile_scannedAt" ON scan_history ("profileId", "scannedAt");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS anycast_scores (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "profileId" uuid NOT NULL,
        "resolvedIp" inet NOT NULL,
        "score" numeric(3,2) NOT NULL DEFAULT 0,
        "sampleCount" integer NOT NULL DEFAULT 0,
        "lastUpdated" TIMESTAMP NOT NULL DEFAULT now(),
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_anycast_scores" PRIMARY KEY ("id"),
        CONSTRAINT "FK_anycast_scores_profile" FOREIGN KEY ("profileId") REFERENCES profiles("id") ON DELETE CASCADE
      );
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_anycast_scores_profile_ip" ON anycast_scores ("profileId", "resolvedIp");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS profile_service_results (
        "profileId" uuid NOT NULL,
        "serviceProfileId" uuid NOT NULL,
        "reachable" boolean NOT NULL DEFAULT false,
        "latencyMs" integer,
        "failureCode" character varying,
        "message" character varying,
        "checkedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profile_service_results" PRIMARY KEY ("profileId", "serviceProfileId"),
        CONSTRAINT "FK_psr_profile" FOREIGN KEY ("profileId") REFERENCES profiles("id") ON DELETE CASCADE,
        CONSTRAINT "FK_psr_service" FOREIGN KEY ("serviceProfileId") REFERENCES online_services("id") ON DELETE CASCADE
      );
    `);

    // Legacy `text[]` testUrls -> rich `jsonb` (no-op when already jsonb).
    // Postgres forbids subqueries in ALTER ... USING, so convert via a temp
    // jsonb column filled by UPDATE ... FROM (subquery allowed there).
    await queryRunner.query(`
      DO $$
      DECLARE t text;
      BEGIN
        SELECT data_type INTO t FROM information_schema.columns
          WHERE table_name = 'online_services' AND column_name = 'testUrls';
        IF t = 'ARRAY' THEN
          ALTER TABLE online_services ADD COLUMN IF NOT EXISTS "__testUrlsJsonb" jsonb;
          UPDATE online_services o
          SET "__testUrlsJsonb" = COALESCE(
                (SELECT jsonb_agg(jsonb_build_object(
                   'url', u, 'deepProbe', true, 'customBytes', false, 'customSuccessCodes', false))
                 FROM unnest(o."testUrls") AS u),
                '[]'::jsonb);
          ALTER TABLE online_services DROP COLUMN "testUrls";
          ALTER TABLE online_services RENAME COLUMN "__testUrlsJsonb" TO "testUrls";
          ALTER TABLE online_services ALTER COLUMN "testUrls" SET NOT NULL;
          ALTER TABLE online_services ALTER COLUMN "testUrls" SET DEFAULT '[]'::jsonb;
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS profile_service_results CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS anycast_scores CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS scan_history CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS profiles CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS scanner_settings CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS online_services CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS subscriptions CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS users CASCADE;`);
    await queryRunner.query(`DROP TYPE IF EXISTS profiles_protocol_enum;`);
    await queryRunner.query(`DROP TYPE IF EXISTS subscriptions_status_enum;`);
  }
}
