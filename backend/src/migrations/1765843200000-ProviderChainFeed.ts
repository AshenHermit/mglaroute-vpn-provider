import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Provider chain + per-provider result schema. Idempotent: on an existing
 * production database it only adds missing columns/tables, never rewrites or
 * deletes existing data. `down()` removes only what this migration introduced.
 */
export class ProviderChainFeed1765843200000 implements MigrationInterface {
  name = 'ProviderChainFeed1765843200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Task 1 settings columns must exist on pre-migration `synchronize` DBs too.
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeSyncIntervalSeconds" integer NOT NULL DEFAULT 3600;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "providerResultExpirationSeconds" integer NOT NULL DEFAULT 900;`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS provider_proxies (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "slug" character varying NOT NULL,
        "name" character varying NOT NULL,
        "asn" character varying NOT NULL,
        "isp" character varying NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_provider_proxies" PRIMARY KEY ("id")
      );
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_provider_proxies_slug" ON provider_proxies ("slug");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS provider_proxy_endpoints (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "providerId" uuid NOT NULL,
        "protocol" character varying NOT NULL,
        "host" character varying NOT NULL,
        "port" integer NOT NULL,
        "configUri" text,
        "priority" integer NOT NULL DEFAULT 0,
        "enabled" boolean NOT NULL DEFAULT true,
        "lastCheckedAt" TIMESTAMP,
        "lastCheckOk" boolean,
        "healthLatencyMs" integer,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_provider_proxy_endpoints" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ppe_provider" FOREIGN KEY ("providerId") REFERENCES provider_proxies("id") ON DELETE CASCADE
      );
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_ppe_provider_protocol_host_port" ON provider_proxy_endpoints ("providerId", "protocol", "host", "port");`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS profile_provider_results (
        "profileId" uuid NOT NULL,
        "providerId" uuid NOT NULL,
        "reachable" boolean NOT NULL DEFAULT false,
        "latencyMs" integer,
        "serviceIds" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "servicesCheckedAt" TIMESTAMP,
        "servicesFingerprint" character varying,
        "anycastWindow" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "anycastScore" numeric(3,2),
        "anycastSamples" integer NOT NULL DEFAULT 0,
        "resolvedIp" character varying,
        "failureCode" character varying,
        "message" character varying,
        "checkedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profile_provider_results" PRIMARY KEY ("profileId", "providerId"),
        CONSTRAINT "FK_ppr_profile" FOREIGN KEY ("profileId") REFERENCES profiles("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ppr_provider" FOREIGN KEY ("providerId") REFERENCES provider_proxies("id") ON DELETE CASCADE
      );
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS profile_provider_service_results (
        "profileId" uuid NOT NULL,
        "providerId" uuid NOT NULL,
        "serviceProfileId" uuid NOT NULL,
        "reachable" boolean NOT NULL DEFAULT false,
        "latencyMs" integer,
        "failureCode" character varying,
        "message" character varying,
        "checkedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_profile_provider_service_results" PRIMARY KEY ("profileId", "providerId", "serviceProfileId"),
        CONSTRAINT "FK_ppsr_provider_result" FOREIGN KEY ("profileId", "providerId") REFERENCES profile_provider_results("profileId", "providerId") ON DELETE CASCADE,
        CONSTRAINT "FK_ppsr_service" FOREIGN KEY ("serviceProfileId") REFERENCES online_services("id") ON DELETE CASCADE
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS profile_provider_service_results CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS profile_provider_results CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS provider_proxy_endpoints CASCADE;`);
    await queryRunner.query(`DROP TABLE IF EXISTS provider_proxies CASCADE;`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "providerResultExpirationSeconds";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "geonodeSyncIntervalSeconds";`);
  }
}
