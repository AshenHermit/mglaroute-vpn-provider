import { ProxySourceSelection1766800000000 } from './1766800000000-ProxySourceSelection';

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

describe('ProxySourceSelection migration', () => {
  it('adds only the new proxy source selection columns idempotently', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ProxySourceSelection1766800000000();

    await migration.up(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "geonodeEnabled"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "geonodeCountries"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "geonodeLimit"');
    expect(sql).toContain('DEFAULT true');
    expect(sql).toContain("DEFAULT 'RU'");
    expect(sql).toContain('DEFAULT 500');
    expect(sql).not.toContain('spysOne');
  });

  it('down removes only the proxy source selection columns', async () => {
    const { queries, queryRunner } = mockQueryRunner();
    const migration = new ProxySourceSelection1766800000000();

    await migration.down(queryRunner);

    const sql = queries.join('\n');
    expect(sql).toContain('DROP COLUMN IF EXISTS "geonodeEnabled"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "geonodeCountries"');
    expect(sql).toContain('DROP COLUMN IF EXISTS "geonodeLimit"');
    expect(sql).not.toContain('spysOne');
    expect(sql.toUpperCase()).not.toContain('DROP TABLE');
  });
});
