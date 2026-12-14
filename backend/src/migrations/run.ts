import 'reflect-metadata';
import { AppDataSource } from '../common/postgres/data-source';

/**
 * One-shot migration runner used by the `migrate` compose service.
 * Exits non-zero when a migration fails so the deploy stops before the
 * backend container is recreated.
 */
async function main(): Promise<void> {
  const dataSource = AppDataSource;
  await dataSource.initialize();
  try {
    const migrations = await dataSource.runMigrations({ transaction: 'each' });
    if (migrations.length === 0) {
      console.log('[migrate] no pending migrations');
    } else {
      console.log(`[migrate] applied ${migrations.length} migration(s): ${migrations.map((m) => m.name).join(', ')}`);
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err) => {
  console.error('[migrate] failed', err);
  process.exit(1);
});
