import { SpysOneSettings1766500000000 } from './1766500000000-SpysOneSettings';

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

describe('SpysOneSettings migration', () => {
  it('adds spys.one settings columns idempotently', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new SpysOneSettings1766500000000();

    await migration.up(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "spysOneEnabled"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "spysOneCountries"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "spysOneXpp"');
    expect(sql).toContain("DEFAULT false");
    expect(sql).toContain("DEFAULT 'RU'");
    expect(sql).toContain('DEFAULT 0');
  });

  it('down removes only spys.one settings columns', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new SpysOneSettings1766500000000();

    await migration.down(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP COLUMN IF EXISTS "spysOneEnabled"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "spysOneCountries"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "spysOneXpp"');
    expect(sql.toUpperCase()).not.toContain('DROP TABLE');
  });
});
