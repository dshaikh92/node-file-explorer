import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { CreateEntry, Entry } from '@file-explorer/shared/domain/files';

const columns = 'id, parent_id AS "parentId", kind, name';

export async function findEntry(client: Pool | PoolClient, id: string): Promise<Entry | undefined> {
  const {
    rows: [entry],
  } = await client.query<Entry>(`SELECT ${columns} FROM entries WHERE id = $1`, [id]);
  return entry;
}

export async function readChildren(
  client: PoolClient,
  folderId: string,
  after: string | null,
  limit: number,
): Promise<Entry[]> {
  const { rows } = await client.query<Entry>(
    `
    SELECT ${columns} FROM entries
    WHERE parent_id = $1 AND ($2::text IS NULL OR name > $2)
    ORDER BY name
    LIMIT $3
  `,
    [folderId, after, limit],
  );
  return rows;
}

export async function insertEntry(
  client: PoolClient,
  parentId: string,
  entry: CreateEntry,
): Promise<Entry | undefined> {
  const {
    rows: [created],
  } = await client.query<Entry>(
    `
      INSERT INTO entries (id, parent_id, kind, name)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT ON CONSTRAINT entries_sibling_name DO NOTHING
      RETURNING ${columns}
    `,
    [randomUUID(), parentId, entry.kind, entry.name],
  );
  return created;
}

export async function updateEntryName(
  database: Pool,
  id: string,
  name: string,
): Promise<Entry | undefined> {
  const {
    rows: [entry],
  } = await database.query<Entry>(
    `UPDATE entries SET name = $2 WHERE id = $1 RETURNING ${columns}`,
    [id, name],
  );
  return entry;
}

export async function removeEntry(database: Pool, id: string): Promise<boolean> {
  const result = await database.query('DELETE FROM entries WHERE id = $1', [id]);
  return result.rowCount !== 0;
}

export async function loadAncestors(
  client: PoolClient,
  ids: string[],
): Promise<Map<string, Entry>> {
  if (!ids.length) return new Map<string, Entry>();
  const { rows } = await client.query<Entry>(
    `
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id, kind, name FROM entries WHERE id = ANY($1::uuid[])
      UNION
      SELECT parent.id, parent.parent_id, parent.kind, parent.name
      FROM entries AS parent JOIN ancestors ON ancestors.parent_id = parent.id
    )
    SELECT ${columns} FROM ancestors
  `,
    [ids],
  );
  return new Map(rows.map((entry) => [entry.id, entry]));
}

export function ancestorTrail(ancestors: Map<string, Entry>, id: string): Entry[] {
  const trail: Entry[] = [];
  let entry = ancestors.get(id);
  while (entry) {
    trail.push(entry);
    entry = entry.parentId === null ? undefined : ancestors.get(entry.parentId);
  }
  return trail.reverse();
}
