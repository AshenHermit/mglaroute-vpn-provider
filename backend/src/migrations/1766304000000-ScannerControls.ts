import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Scanner control settings. Idempotent: only adds missing columns on an
 * existing database. `down()` removes only columns introduced here.
 */
export class ScannerControls1766304000000 implements MigrationInterface {
  name = 'ScannerControls1766304000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "scanTimeoutSeconds" integer NOT NULL DEFAULT 1800;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "maxProfilesPerScan" integer NOT NULL DEFAULT 500;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "profileScanCursor" character varying NOT NULL DEFAULT '';`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "profileScanCursor";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "maxProfilesPerScan";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "scanTimeoutSeconds";`);
  }
}
