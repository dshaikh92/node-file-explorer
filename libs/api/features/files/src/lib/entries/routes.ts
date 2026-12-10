import express, { Router } from 'express';
import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import { ApiError, responseRequestId } from '@file-explorer/api/core/http';
import { createChild, deleteEntry, listFolder, renameEntry } from './service.ts';
import { parseCreateEntry, parseEntryId, parseRenameEntry } from './validation.ts';

const parseJson = express.json({ limit: '8kb' });
const jsonBody: RequestHandler = (request, response, next) => {
  if (request.is('application/json') === false) {
    return next(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send an application/json body.'));
  }
  parseJson(request, response, (error?: unknown) => {
    if (
      error &&
      typeof error === 'object' &&
      'status' in error &&
      error.status === 400 &&
      !('type' in error)
    ) {
      return next(new ApiError(400, 'INVALID_BODY', 'Send a valid request body.'));
    }
    next(error);
  });
};

export function entryRoutes(database: Pool): Router {
  const router = Router();

  router.get('/folders/:id/children', async (request, response) => {
    const id = parseEntryId(request.params.id);
    const page = await listFolder(database, id, request.query.cursor, responseRequestId(response));
    response.json(page);
  });

  router.post('/folders/:id/children', jsonBody, async (request, response) => {
    const id = parseEntryId(request.params.id);
    const entry = await createChild(
      database,
      id,
      parseCreateEntry(request.body),
      responseRequestId(response),
    );
    response.status(201).json(entry);
  });

  router.patch('/entries/:id', jsonBody, async (request, response) => {
    const id = parseEntryId(request.params.id);
    const entry = await renameEntry(
      database,
      id,
      parseRenameEntry(request.body),
      responseRequestId(response),
    );
    response.json(entry);
  });

  router.delete('/entries/:id', async (request, response) => {
    const id = parseEntryId(request.params.id);
    await deleteEntry(database, id, responseRequestId(response));
    response.status(204).end();
  });

  return router;
}
