import { Client } from 'pg';

/**
 * One-off idempotent conversion: online_services.testUrls text[] -> jsonb
 * (rich ServiceTestUrl objects). Must run BEFORE TypeORM synchronize,
 * which cannot safely alter array->jsonb with existing data.
 * Returns SQL to run, or null when column already jsonb / table absent.
 */
export function legacyTestUrlsConversionSql(columnType: string | undefined): string | null {
  if (!columnType || columnType === 'jsonb') return null;
  // Legacy rows are plain strings. Postgres forbids subqueries in the
  // ALTER ... USING transform, so convert via a temp column + UPDATE.
  return `
ALTER TABLE online_services ADD COLUMN IF NOT EXISTS "__testUrlsJsonb" jsonb;
UPDATE online_services o
SET "__testUrlsJsonb" = COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('url', u, 'deepProbe', true, 'customBytes', false, 'customSuccessCodes', false))
       FROM unnest(o."testUrls") AS u),
      '[]'::jsonb);
ALTER TABLE online_services DROP COLUMN "testUrls";
ALTER TABLE online_services RENAME COLUMN "__testUrlsJsonb" TO "testUrls";
ALTER TABLE online_services ALTER COLUMN "testUrls" SET NOT NULL;
ALTER TABLE online_services ALTER COLUMN "testUrls" SET DEFAULT '[]'::jsonb`;
}

export async function convertLegacyTestUrlsColumn(config: {
  host: string; port: number; user: string; password: string; database: string; ssl?: boolean;
}): Promise<void> {
  const client = new Client({ ...config, ssl: config.ssl ? { rejectUnauthorized: false } : false });
  try {
    await client.connect();
    const { rows } = await client.query<{ data_type: string; udt_name: string }>(
      `SELECT data_type, udt_name FROM information_schema.columns
        WHERE table_name = 'online_services' AND column_name = 'testUrls'`,
    );
    if (!rows.length) return;
    const { data_type, udt_name } = rows[0];
    const sql = legacyTestUrlsConversionSql(data_type === 'ARRAY' ? udt_name : data_type);
    if (sql) await client.query(sql);
  } finally {
    await client.end().catch(() => undefined);
  }
}
