import {
  isEntryId,
  ROOT_ID,
  validName,
  type CreateEntry,
  type RenameEntry,
} from '@file-explorer/shared/domain/files';
import { ApiError } from '@file-explorer/api/core/http';

export function parseEntryId(value: unknown): string {
  if (value === 'root') return ROOT_ID;
  if (typeof value !== 'string' || !isEntryId(value)) {
    throw new ApiError(400, 'INVALID_ID', 'Use a valid entry ID or root.');
  }
  return value.toLowerCase();
}

function assertEntryName(body: unknown): asserts body is { name: string } {
  if (
    !body ||
    typeof body !== 'object' ||
    !('name' in body) ||
    typeof body.name !== 'string' ||
    !validName(body.name)
  ) {
    throw new ApiError(400, 'INVALID_NAME', 'Use a valid name of up to 255 characters.');
  }
}

export function parseCreateEntry(body: unknown): CreateEntry {
  assertEntryName(body);
  if (!('kind' in body) || (body.kind !== 'file' && body.kind !== 'folder')) {
    throw new ApiError(400, 'INVALID_KIND', 'Kind must be file or folder.');
  }
  return { name: body.name, kind: body.kind };
}

export function parseRenameEntry(body: unknown): RenameEntry {
  assertEntryName(body);
  return { name: body.name };
}
