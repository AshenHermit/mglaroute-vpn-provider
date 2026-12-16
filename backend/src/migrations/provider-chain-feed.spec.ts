import { ProviderChainFeed1765843200000 } from './1765843200000-ProviderChainFeed';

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

describe('ProviderChainFeed migration', () => {
  it('creates provider chain tables idempotently with required FKs and settings columns', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ProviderChainFeed1765843200000();

    await migration.up(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS provider_proxies');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS provider_proxy_endpoints');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS profile_provider_results');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS profile_provider_service_results');
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "geonodeSyncIntervalSeconds"');
    expect(sql).toContain('ALTER TABLE scanner_settings ADD COLUMN IF NOT EXISTS "providerResultExpirationSeconds"');

    // Endpoints -> providers: explicit FK to provider_proxies present in up().
    expect(sql).toMatch(/FOREIGN KEY \("providerId"\) REFERENCES provider_proxies\("id"\) ON DELETE CASCADE/);
    // Provider results -> profiles and providers.
    expect(sql).toContain('FOREIGN KEY ("profileId") REFERENCES profiles("id") ON DELETE CASCADE');
    // Provider service results -> provider results (composite) and online_services.
    expect(sql).toContain('FOREIGN KEY ("profileId", "providerId") REFERENCES profile_provider_results("profileId", "providerId") ON DELETE CASCADE');
    expect(sql).toContain('FOREIGN KEY ("serviceProfileId") REFERENCES online_services("id") ON DELETE CASCADE');

    // Never destructive in up().
    expect(sql.toUpperCase()).not.toContain('DROP TABLE');
    expect(sql.toUpperCase()).not.toContain('DELETE FROM');
  });

  it('down() drops only the new tables and leaves baseline-owned settings columns intact', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ProviderChainFeed1765843200000();

    await migration.down(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP TABLE IF EXISTS profile_provider_service_results');
    expect(sql).toContain('DROP TABLE IF EXISTS profile_provider_results');
    expect(sql).toContain('DROP TABLE IF EXISTS provider_proxy_endpoints');
    expect(sql).toContain('DROP TABLE IF EXISTS provider_proxies');
    // Baseline migration owns these settings columns; Task 2 rollback must not drop them.
    expect(sql).not.toContain('DROP COLUMN');
    expect(sql).not.toContain('geonodeSyncIntervalSeconds');
    expect(sql).not.toContain('providerResultExpirationSeconds');
    expect(sql.toUpperCase()).not.toContain('DROP TABLE IF EXISTS profiles');
    expect(sql.toUpperCase()).not.toContain('DROP TABLE IF EXISTS scanner_settings');
  });
});
