import { BaselineSchema1765500000000 } from './1765500000000-BaselineSchema';

function mockQueryRunner() {
  const queries: string[] = [];
  return {
    queries,
    queryRunner: {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        return [];
      }),
    } as any,
  };
}

describe('BaselineSchema migration', () => {
  it('creates every table idempotently and converts legacy testUrls', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new BaselineSchema1765500000000();

    await migration.up(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS users');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS subscriptions');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS online_services');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS scanner_settings');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS profiles');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS scan_history');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS anycast_scores');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS profile_service_results');
    // Deep-probe settings columns are added even when the table already exists.
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceProbeDeepEnabled"');
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceProbeBodyBytes"');
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "serviceSuccessStatusCodes"');
    // Task 1 provider sync/freshness settings on pre-existing DBs.
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeSyncIntervalSeconds"');
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "providerResultExpirationSeconds"');
    // Legacy string[] -> rich jsonb conversion only runs for ARRAY columns.
    expect(sql).toContain("IF t = 'ARRAY'");
    expect(sql).toContain('jsonb_build_object');
    // No destructive statements in up().
    expect(sql.toUpperCase()).not.toContain('DROP TABLE');
    expect(sql.toUpperCase()).not.toContain(' TRUNCATE ');
    expect(sql.toUpperCase()).not.toContain('DELETE FROM');
  });

  it('down() drops only the baseline schema objects', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new BaselineSchema1765500000000();

    await migration.down(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP TABLE IF EXISTS profile_service_results');
    expect(sql).toContain('DROP TYPE IF EXISTS profiles_protocol_enum');
  });
});
