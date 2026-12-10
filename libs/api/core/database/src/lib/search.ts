import type { PoolClient } from 'pg';
import type { SearchHit } from '@file-explorer/shared/domain/files';
import { ancestorTrail, loadAncestors } from './entries.ts';

type FileRow = Pick<SearchHit, 'id' | 'parentId' | 'kind' | 'name'> & { parentId: string };

export async function exactFiles(
  client: PoolClient,
  name: string,
  parentId: string | null,
  after: string | null,
  limit: number,
): Promise<FileRow[]> {
  const { rows } = await client.query<FileRow>(
    `
    SELECT id, parent_id AS "parentId", kind, name FROM entries
    WHERE kind = 'file' AND name = $1
      AND ($2::uuid IS NULL OR parent_id = $2)
      AND ($3::uuid IS NULL OR id > $3)
    ORDER BY id
    LIMIT $4
  `,
    [name, parentId, after, limit],
  );
  return rows;
}

export function prefixQuery(
  prefix: string,
  parentId: string | null,
): { text: string; values: string[] } {
  const pattern = prefix.replace(/[!%_]/g, '!$&') + '%';
  const values = parentId === null ? [pattern] : [pattern, parentId];
  const parentFilter = parentId === null ? '' : 'AND parent_id = $2';
  const order = parentId === null ? 'name, id' : 'name';
  return {
    text: `
      SELECT id, parent_id AS "parentId", kind, name FROM entries
      WHERE kind = 'file' AND name LIKE $1 ESCAPE '!' ${parentFilter}
      ORDER BY ${order}
      LIMIT 10
    `,
    values,
  };
}

export async function prefixFiles(
  client: PoolClient,
  prefix: string,
  parentId: string | null,
): Promise<FileRow[]> {
  const { rows } = await client.query<FileRow>(prefixQuery(prefix, parentId));
  return rows;
}

export async function withParentPaths(client: PoolClient, files: FileRow[]): Promise<SearchHit[]> {
  const ids = [...new Set(files.map((file) => file.parentId))];
  const ancestors = await loadAncestors(client, ids);
  const paths = new Map(
    ids.map((id) => {
      const names = ancestorTrail(ancestors, id)
        .slice(1)
        .map((entry) => entry.name);
      return [id, '/' + names.join('/')];
    }),
  );
  return files.map((file) => ({ ...file, parentPath: paths.get(file.parentId)! }));
}
