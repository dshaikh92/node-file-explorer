import type { Pool } from 'pg';
import { isEntryId } from '@file-explorer/shared/domain/files';
import type { Page, SearchHit } from '@file-explorer/shared/domain/files';
import {
  exactFiles,
  prefixFiles,
  transaction,
  withParentPaths,
} from '@file-explorer/api/core/database';
import { PAGE_SIZE, readCursor, toPage } from '@file-explorer/api/core/http';
import { createLogger } from '@file-explorer/api/core/logging';
import { requireFolder } from '../entries/service.ts';

const logger = createLogger('search');

export async function searchExact(
  database: Pool,
  name: string,
  parentId: string | null,
  cursor: unknown,
  requestId?: string,
): Promise<Page<SearchHit>> {
  const scope = JSON.stringify(['exact', parentId, name]);
  const after = readCursor(cursor, scope, isEntryId);
  const page = await transaction(
    database,
    async (client) => {
      if (parentId !== null) await requireFolder(client, parentId);
      const rows = await exactFiles(client, name, parentId, after, PAGE_SIZE + 1);
      const { items, nextCursor } = toPage(rows, scope, (row) => row.id);
      return { items: await withParentPaths(client, items), nextCursor };
    },
    true,
    requestId,
  );
  logger.debug('Exact search completed', {
    requestId,
    scope: parentId === null ? 'global' : 'folder',
    resultCount: page.items.length,
    hasMore: page.nextCursor !== null,
  });
  return page;
}

export async function suggestFiles(
  database: Pool,
  prefix: string,
  parentId: string | null,
  requestId?: string,
): Promise<SearchHit[]> {
  const hits =
    prefix === '' && parentId === null
      ? []
      : await transaction(
          database,
          async (client) => {
            if (parentId !== null) await requireFolder(client, parentId);
            if (prefix === '') return [];
            const rows = await prefixFiles(client, prefix, parentId);
            return withParentPaths(client, rows);
          },
          true,
          requestId,
        );
  logger.debug('Prefix suggestions completed', {
    requestId,
    scope: parentId === null ? 'global' : 'folder',
    resultCount: hits.length,
  });
  return hits;
}
