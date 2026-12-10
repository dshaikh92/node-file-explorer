import type { Pool, PoolClient } from 'pg';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';

const logger = createLogger('database');

export async function transaction<T>(
  database: Pool,
  work: (client: PoolClient) => Promise<T>,
  readOnly = false,
  requestId?: string,
): Promise<T> {
  const client = await database.connect();
  let discardClient = false;
  try {
    await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      discardClient = true;
      logger.error('Database rollback failed', { requestId, ...errorFields(rollbackError) });
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}
