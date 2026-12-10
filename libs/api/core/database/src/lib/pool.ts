import { Pool } from 'pg';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';

const logger = createLogger('database');

export function createPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2_000,
    statement_timeout: 30_000,
  });
  pool.on('error', (error) => {
    logger.error('Idle PostgreSQL connection failed', errorFields(error));
  });
  return pool;
}
