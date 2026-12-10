import express from 'express';
import type { Express } from 'express';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { findEntry } from '@file-explorer/api/core/database';
import { entryRoutes, searchRoutes } from '@file-explorer/api/features/files';
import {
  ApiError,
  errorResponse,
  logRequests,
  recordRequestFailure,
} from '@file-explorer/api/core/http';
import { ROOT_ID } from '@file-explorer/shared/domain/files';

export function createApp(database: Pool, webDirectory?: string): Express {
  const app = express();
  const api = express.Router();
  app.disable('x-powered-by');
  app.use(logRequests);

  api.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  api.get('/ready', async (_request, response) => {
    try {
      const root = await findEntry(database, ROOT_ID);
      if (root?.kind === 'folder') {
        response.json({ status: 'ready' });
        return;
      }
      recordRequestFailure(response, 'READINESS_ROOT_UNAVAILABLE');
    } catch (error) {
      recordRequestFailure(response, 'READINESS_DATABASE_UNAVAILABLE', error);
    }
    response.status(503).json({ status: 'unavailable' });
  });

  api.use(entryRoutes(database), searchRoutes(database));
  api.use((_request, _response, next) => {
    next(new ApiError(404, 'ROUTE_NOT_FOUND', 'Route not found.'));
  });
  app.use('/api', api);
  if (webDirectory) {
    app.use(express.static(webDirectory, { index: false }));
    app.get(['/', '/folders/:id'], (_request, response) => {
      response.sendFile(join(webDirectory, 'index.html'), {
        headers: { 'Cache-Control': 'no-cache' },
      });
    });
  }
  app.use((_request, _response, next) => {
    next(new ApiError(404, 'ROUTE_NOT_FOUND', 'Route not found.'));
  });
  app.use(errorResponse);
  return app;
}
