import { accessSync } from 'node:fs';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { createApp } from '@file-explorer/api/shell';
import { createPool } from '@file-explorer/api/core/database';
import { createLogger, errorFields } from '@file-explorer/api/core/logging';

const logger = createLogger('server');

async function start(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    logger.error('Set DATABASE_URL or copy .env.example to .env');
    process.exitCode = 1;
    return;
  }

  const host = process.env.API_HOST ?? '127.0.0.1';
  const port = Number(process.env.API_PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    logger.error('API_PORT must be an integer from 1 to 65535');
    process.exitCode = 1;
    return;
  }

  const webDirectory = process.argv[2] ? resolve(process.argv[2]) : undefined;
  if (webDirectory) accessSync(resolve(webDirectory, 'index.html'));

  const database = createPool(databaseUrl);
  const server = createApp(database, webDirectory).listen(port, host);
  await once(server, 'listening');
  logger.info('API listening', { host, port });

  let stopping = false;
  function shutdown(signal?: NodeJS.Signals): void {
    if (stopping) return;
    stopping = true;
    logger.info('API stopping', { signal });
    server.close((error) => {
      if (error) {
        logger.error('Failed to close the HTTP server', errorFields(error));
        process.exitCode = 1;
      }
      void database
        .end()
        .then(() => logger.info('API stopped'))
        .catch((error: unknown) => {
          logger.error('Failed to close the database pool', errorFields(error));
          process.exitCode = 1;
        });
    });
  }

  server.on('error', (error) => {
    logger.error('HTTP server failed', errorFields(error));
    process.exitCode = 1;
    shutdown();
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

try {
  await start();
} catch (error) {
  logger.error('API startup failed', errorFields(error));
  process.exitCode = 1;
}
