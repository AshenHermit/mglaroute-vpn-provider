import { legacyTestUrlsConversionSql } from './legacy-test-urls-migration';

describe('legacyTestUrlsConversionSql', () => {
  it('returns null for jsonb/missing column', () => {
    expect(legacyTestUrlsConversionSql('jsonb')).toBeNull();
    expect(legacyTestUrlsConversionSql(undefined)).toBeNull();
  });

  it('avoids subqueries in ALTER ... USING (Postgres rejects them)', () => {
    const sql = legacyTestUrlsConversionSql('text[]') ?? '';
    expect(sql).not.toContain('ALTER TABLE online_services\nALTER COLUMN "testUrls" TYPE jsonb\nUSING');
    expect(sql).toContain('UPDATE online_services');
    expect(sql).toContain('RENAME COLUMN "__testUrlsJsonb" TO "testUrls"');
    expect(sql).toContain('SET NOT NULL');
    expect(sql).toContain("SET DEFAULT '[]'::jsonb");
  });
});
