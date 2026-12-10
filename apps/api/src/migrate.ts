import { createPool, migrate } from '@file-explorer/api/core/database';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';

const logger = createLogger('migrations');

async function run(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    logger.error('Set DATABASE_URL before running migrations');
    process.exitCode = 1;
    return;
  }
  const database = createPool(url);
  try {
    const pending = await migrate(database);
    if (pending.length) logger.info('Applied database migrations', { migrations: pending });
    else logger.info('Database is up to date');
  } finally {
    await database.end();
  }
}

try {
  await run();
} catch (error) {
  logger.error('Database migration failed', errorFields(error));
  process.exitCode = 1;
}
