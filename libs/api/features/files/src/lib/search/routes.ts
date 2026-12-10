import { validName } from '@file-explorer/shared/domain/files';
import { Router } from 'express';
import type { Pool } from 'pg';
import { ApiError, responseRequestId } from '@file-explorer/api/core/http';
import { parseEntryId } from '../entries/validation.ts';
import { searchExact, suggestFiles } from './service.ts';

function searchParent(value: unknown): string | null {
  return value === undefined ? null : parseEntryId(value);
}

export function searchRoutes(database: Pool): Router {
  const router = Router();

  router.get('/files/search', async (request, response) => {
    const { name, cursor } = request.query;
    if (typeof name !== 'string' || !validName(name)) {
      throw new ApiError(400, 'INVALID_NAME', 'Provide a complete file name.');
    }
    const parentId = searchParent(request.query.parentId);
    const result = await searchExact(database, name, parentId, cursor, responseRequestId(response));
    response.json(result);
  });

  router.get('/files/suggestions', async (request, response) => {
    const { prefix } = request.query;
    if (
      typeof prefix !== 'string' ||
      [...prefix].length > 255 ||
      !prefix.isWellFormed() ||
      /\p{Cc}/u.test(prefix)
    ) {
      throw new ApiError(400, 'INVALID_PREFIX', 'Provide a prefix of up to 255 characters.');
    }
    const parentId = searchParent(request.query.parentId);
    const result = await suggestFiles(database, prefix, parentId, responseRequestId(response));
    response.json(result);
  });

  return router;
}
