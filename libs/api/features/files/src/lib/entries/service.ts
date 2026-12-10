import type { Pool, PoolClient } from 'pg';
import { ROOT_ID, validName } from '@file-explorer/shared/domain/files';
import type {
  CreateEntry,
  Entry,
  FolderPage,
  RenameEntry,
} from '@file-explorer/shared/domain/files';
import {
  ancestorTrail,
  findEntry,
  insertEntry,
  loadAncestors,
  readChildren,
  removeEntry,
  transaction,
  updateEntryName,
} from '@file-explorer/api/core/database';
import { ApiError, PAGE_SIZE, readCursor, toPage } from '@file-explorer/api/core/http';
import { createLogger } from '@file-explorer/api/core/logging';

const logger = createLogger('entries');

export async function requireFolder(client: PoolClient, id: string): Promise<Entry> {
  const entry = await findEntry(client, id);
  if (!entry) throw new ApiError(404, 'FOLDER_NOT_FOUND', 'Folder not found.');
  if (entry.kind !== 'folder') {
    throw new ApiError(409, 'NOT_A_FOLDER', 'The parent must be a folder.');
  }
  return entry;
}

export async function createChild(
  database: Pool,
  parentId: string,
  entry: CreateEntry,
  requestId?: string,
): Promise<Entry> {
  const created = await transaction(
    database,
    async (client) => {
      await requireFolder(client, parentId);
      try {
        const created = await insertEntry(client, parentId, entry);
        if (!created)
          throw new ApiError(409, 'DUPLICATE_NAME', 'This folder already contains that name.');
        return created;
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === '23503') {
          throw new ApiError(404, 'FOLDER_NOT_FOUND', 'Folder not found.');
        }
        throw error;
      }
    },
    false,
    requestId,
  );
  logger.info('Entry created', { requestId, parentId, entryId: created.id, kind: created.kind });
  return created;
}

export async function listFolder(
  database: Pool,
  id: string,
  cursor: unknown,
  requestId?: string,
): Promise<FolderPage> {
  const scope = `children:${id}`;
  const after = readCursor(cursor, scope, validName);
  const page = await transaction(
    database,
    async (client): Promise<FolderPage> => {
      const folder = await requireFolder(client, id);
      const ancestors = await loadAncestors(client, [id]);
      const rows = await readChildren(client, id, after, PAGE_SIZE + 1);
      return {
        folder,
        breadcrumbs: ancestorTrail(ancestors, id),
        ...toPage(rows, scope, (row) => row.name),
      };
    },
    true,
    requestId,
  );
  logger.debug('Folder listed', {
    requestId,
    folderId: id,
    resultCount: page.items.length,
    hasMore: page.nextCursor !== null,
  });
  return page;
}

export async function renameEntry(
  database: Pool,
  id: string,
  entry: RenameEntry,
  requestId?: string,
): Promise<Entry> {
  if (id === ROOT_ID)
    throw new ApiError(409, 'ROOT_PROTECTED', 'The root folder cannot be renamed.');
  const renamed = await updateEntryName(database, id, entry.name).catch((error: unknown) => {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23505' &&
      'constraint' in error &&
      error.constraint === 'entries_sibling_name'
    ) {
      throw new ApiError(409, 'DUPLICATE_NAME', 'This folder already contains that name.');
    }
    throw error;
  });
  if (!renamed) throw new ApiError(404, 'ENTRY_NOT_FOUND', 'Entry not found.');
  logger.info('Entry renamed', {
    requestId,
    entryId: id,
    parentId: renamed.parentId ?? undefined,
    kind: renamed.kind,
  });
  return renamed;
}

export async function deleteEntry(database: Pool, id: string, requestId?: string): Promise<void> {
  if (id === ROOT_ID)
    throw new ApiError(409, 'ROOT_PROTECTED', 'The root folder cannot be deleted.');
  if (!(await removeEntry(database, id))) {
    throw new ApiError(404, 'ENTRY_NOT_FOUND', 'Entry not found.');
  }
  logger.info('Entry deleted', { requestId, entryId: id });
}
