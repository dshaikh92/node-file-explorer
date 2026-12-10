import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { createLogger } from '@file-explorer/api/core/logging';
import { transaction } from './transaction.ts';

const logger = createLogger('migrations');

export async function migrate(database: Pool): Promise<string[]> {
  const directory = new URL('../../migrations/', import.meta.url);
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  return transaction(database, async (client) => {
    // Serialize migration runs in this database, including creation of the ledger.
    await client.query('SELECT pg_advisory_xact_lock(1639028841)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const applied = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const pending = names.filter((name) => !applied.rows.some((row) => row.name === name));
    for (const name of pending) {
      logger.debug('Applying database migration', { migration: name });
      await client.query(await readFile(new URL(name, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    }
    return pending;
  });
}
