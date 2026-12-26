import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * spys.one provider source settings. Idempotent: only adds missing columns on
 * an existing database. `down()` removes only columns introduced here.
 */
export class SpysOneSettings1766500000000 implements MigrationInterface {
  name = 'SpysOneSettings1766500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "spysOneEnabled" boolean NOT NULL DEFAULT false;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "spysOneCountries" character varying NOT NULL DEFAULT 'RU';`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "spysOneCountries";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "spysOneEnabled";`);
  }
}
