import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Independent proxy source selection settings. Idempotent: only adds missing
 * columns on an existing database. `down()` removes only columns introduced here.
 */
export class ProxySourceSelection1766800000000 implements MigrationInterface {
  name = 'ProxySourceSelection1766800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeEnabled" boolean NOT NULL DEFAULT true;`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeCountries" character varying NOT NULL DEFAULT 'RU';`);
    await queryRunner.query(`ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeLimit" integer NOT NULL DEFAULT 500;`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "geonodeLimit";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "geonodeCountries";`);
    await queryRunner.query(`ALTER TABLE scanner_settings DROP COLUMN IF EXISTS "geonodeEnabled";`);
  }
}
