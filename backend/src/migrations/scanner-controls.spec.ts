import { ScannerControls1766304000000 } from './1766304000000-ScannerControls';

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

describe('ScannerControls migration', () => {
  it('adds scanner control settings columns idempotently', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ScannerControls1766304000000();

    await migration.up(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "scanTimeoutSeconds"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "maxProfilesPerScan"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "profileScanCursor"');
    expect(sql).toContain("DEFAULT 1800");
    expect(sql).toContain("DEFAULT 500");
  });

  it('down removes only scanner control columns', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ScannerControls1766304000000();

    await migration.down(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP COLUMN IF EXISTS "scanTimeoutSeconds"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "maxProfilesPerScan"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "profileScanCursor"');
    expect(sql.toUpperCase()).not.toContain('DROP TABLE');
  });
});
