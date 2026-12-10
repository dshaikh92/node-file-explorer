import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import type { Pool } from 'pg';
import type {
  Entry,
  EntryKind,
  FolderPage,
  Page,
  SearchHit,
} from '@file-explorer/shared/domain/files';
import { createPool, migrate, prefixQuery } from '@file-explorer/api/core/database';
import { createApp } from '@file-explorer/api/shell';
import { ROOT_ID } from '@file-explorer/shared/domain/files';

const databaseName = `file_explorer_test_${randomUUID().replaceAll('-', '')}`;
let admin: Pool | undefined;
let database: Pool | undefined;
let createdDatabase = false;
let server: Server | undefined;
let origin: string;

before(async (context) => {
  const configuredUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  assert.ok(
    configuredUrl,
    'Set TEST_DATABASE_URL or DATABASE_URL to a local PostgreSQL connection.',
  );
  const url = new URL(configuredUrl);
  admin = createPool(url.href);
  await admin.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0 ENCODING 'UTF8'`);
  createdDatabase = true;
  context.diagnostic(`Integration database: ${databaseName}`);
  url.pathname = `/${databaseName}`;
  database = createPool(url.href);

  server = createApp(database).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  await expectProbe('health', 200, 'ok');
  await expectProbe('ready', 503, 'unavailable');

  const applied = await Promise.all([migrate(database), migrate(database)]);
  assert.ok(applied.some((names) => names.length >= 2));
  assert.ok(applied.some((names) => names.length === 0));
});

after(async () => {
  try {
    if (server?.listening)
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => (error ? reject(error) : resolve()));
      });
  } finally {
    try {
      await database?.end();
      if (createdDatabase) await admin?.query(`DROP DATABASE "${databaseName}"`);
    } finally {
      await admin?.end();
    }
  }
});

const children = (id: string): string => `/folders/${id}/children`;
const remove = (id: string): Promise<Response> =>
  fetch(origin + `/entries/${id}`, { method: 'DELETE' });
const rename = (id: string, name: string): Promise<Response> =>
  fetch(origin + `/entries/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
const list = (id: string, cursor?: string): Promise<FolderPage> =>
  get<FolderPage>(children(id), cursor ? { cursor } : {});
const exact = (name: string, filters: Record<string, string> = {}): Promise<Page<SearchHit>> =>
  get<Page<SearchHit>>('/files/search', { name, ...filters });
const suggest = (prefix: string, filters: Record<string, string> = {}): Promise<SearchHit[]> =>
  get<SearchHit[]>('/files/suggestions', { prefix, ...filters });

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${origin}${path}?${new URLSearchParams(params).toString()}`);
  assert.equal(response.status, 200, await response.clone().text());
  return response.json() as Promise<T>;
}

function post(parentId: string, name: string, kind: EntryKind = 'file'): Promise<Response> {
  return fetch(origin + children(parentId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, kind }),
  });
}

async function create(parentId: string, name: string, kind?: EntryKind): Promise<Entry> {
  const response = await post(parentId, name, kind);
  assert.equal(response.status, 201, await response.clone().text());
  return response.json() as Promise<Entry>;
}

async function expectError(response: Response, status: number, code: string): Promise<void> {
  assert.equal(response.status, status);
  const body: unknown = await response.json();
  assert.ok(body && typeof body === 'object' && 'code' in body && 'message' in body);
  assert.equal(body.code, code);
  assert.equal(typeof body.message, 'string');
}

async function expectProbe(path: string, status: number, state: string): Promise<void> {
  const response = await fetch(`${origin}/${path}`);
  assert.equal(response.status, status, `/${path} should report ${state}`);
  assert.deepEqual(await response.json(), { status: state });
}

void test('reports healthy and ready once the database has been migrated', async () => {
  await expectProbe('health', 200, 'ok');
  await expectProbe('ready', 200, 'ready');
});

void test('migrates an empty root, creates nested entries and resolves breadcrumbs', async () => {
  const root = await list('root');
  assert.equal(root.folder.id, ROOT_ID);
  assert.deepEqual(root.items, []);
  const projects = await create('root', 'Projects', 'folder');
  const nested = await create(projects.id, '2026', 'folder');
  const file = await create(nested.id, 'report.txt');
  assert.deepEqual(
    (await list(nested.id)).breadcrumbs.map((item) => item.name),
    ['Root', 'Projects', '2026'],
  );
  assert.deepEqual((await list(nested.id)).items, [file]);
  await expectError(await post(file.id, 'child'), 409, 'NOT_A_FOLDER');
  await expectError(await post(nested.id, 'report.txt', 'folder'), 409, 'DUPLICATE_NAME');
  await expectError(await post(nested.id, '../escape'), 400, 'INVALID_NAME');
  await expectError(await post(nested.id, '\ud800'), 400, 'INVALID_NAME');
  await expectError(await fetch(origin + children('bad-id')), 400, 'INVALID_ID');
  await expectError(await fetch(origin + children(randomUUID())), 404, 'FOLDER_NOT_FOUND');

  const attempts = await Promise.all([post(nested.id, 'race'), post(nested.id, 'race')]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409]);
});

void test('paginates children and global exact search with scope-bound cursors', async () => {
  const parent = await create('root', 'Pagination', 'folder');
  const names = Array.from({ length: 51 }, (_, index) => `page-${String(index).padStart(2, '0')}`);
  const folders = await Promise.all(names.map((name) => create(parent.id, name, 'folder')));
  await Promise.all(folders.map((folder) => create(folder.id, 'same.txt')));

  const first = await list(parent.id);
  assert.deepEqual(
    first.items.map((row) => row.name),
    names.slice(0, 50),
  );
  assert.ok(first.nextCursor);
  const second = await list(parent.id, first.nextCursor);
  assert.deepEqual(
    second.items.map((row) => row.name),
    names.slice(50),
  );
  assert.equal(second.nextCursor, null);
  const invalid = new URLSearchParams({ cursor: first.nextCursor });
  await expectError(
    await fetch(`${origin}${children('root')}?${invalid.toString()}`),
    400,
    'INVALID_CURSOR',
  );

  const matches = await exact('same.txt');
  assert.equal(matches.items.length, 50);
  assert.ok(matches.nextCursor);
  const remaining = await exact('same.txt', { cursor: matches.nextCursor });
  assert.equal(remaining.items.length, 1);
  assert.equal(remaining.nextCursor, null);
  assert.equal(new Set([...matches.items, ...remaining.items].map((row) => row.id)).size, 51);
  const wrongQuery = new URLSearchParams({ name: 'other.txt', cursor: matches.nextCursor });
  await expectError(
    await fetch(`${origin}/files/search?${wrongQuery.toString()}`),
    400,
    'INVALID_CURSOR',
  );
});

void test('returns 415 for an unsupported JSON charset when creating an entry', async () => {
  const response = await fetch(origin + children('root'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=iso-8859-1' },
    body: JSON.stringify({ name: 'unsupported.txt', kind: 'file' }),
  });
  await expectError(response, 415, 'UNSUPPORTED_CHARSET');
});

void test('rejects invalid request bodies without writing an entry', async () => {
  const parent = await create('root', 'Request validation', 'folder');
  const path = origin + children(parent.id);
  const body = JSON.stringify({ name: 'body-test.txt', kind: 'file' });
  const json = 'application/json';
  const cases: { headers: HeadersInit; body: string; status: number; code: string }[] = [
    {
      headers: { 'Content-Type': 'text/plain' },
      body,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    },
    {
      headers: { 'Content-Type': json, 'Content-Encoding': 'unknown' },
      body,
      status: 415,
      code: 'UNSUPPORTED_CONTENT_ENCODING',
    },
    {
      headers: { 'Content-Type': json, 'Content-Encoding': 'gzip' },
      body,
      status: 400,
      code: 'INVALID_BODY',
    },
    { headers: { 'Content-Type': json }, body: '{', status: 400, code: 'INVALID_JSON' },
    {
      headers: { 'Content-Type': json },
      body: body.padEnd(8193),
      status: 413,
      code: 'BODY_TOO_LARGE',
    },
  ];
  for (const { headers, body, status, code } of cases) {
    await expectError(await fetch(path, { method: 'POST', headers, body }), status, code);
  }
  const compressedHeaders = { 'Content-Type': json, 'Content-Encoding': 'gzip' };
  await expectError(
    await fetch(path, {
      method: 'POST',
      headers: compressedHeaders,
      body: new Uint8Array(gzipSync(body.padEnd(8193))),
    }),
    413,
    'BODY_TOO_LARGE',
  );
  assert.deepEqual((await list(parent.id)).items, []);

  const accepted = await fetch(path, {
    method: 'POST',
    headers: compressedHeaders,
    body: new Uint8Array(gzipSync(body.padEnd(8192))),
  });
  assert.equal(accepted.status, 201);
  assert.equal((await list(parent.id)).items[0].name, 'body-test.txt');
});

void test('validates a scoped suggestion parent even with an empty prefix', async () => {
  assert.deepEqual(await suggest('', { parentId: 'root' }), []);
  const missing = new URLSearchParams({ prefix: '', parentId: randomUUID() });
  await expectError(await fetch(`${origin}/files/suggestions?${missing}`), 404, 'FOLDER_NOT_FOUND');

  const entry = await create('root', 'not-a-folder.txt');
  const file = new URLSearchParams({ prefix: '', parentId: entry.id });
  await expectError(await fetch(`${origin}/files/suggestions?${file}`), 409, 'NOT_A_FOLDER');
});

void test('finds exact file names and returns ten ordered literal prefix matches', async () => {
  const projects = await create('root', 'Exact search', 'folder');
  const nested = await create(projects.id, 'Nested', 'folder');
  const filename = 'exact-report.txt';
  await create(projects.id, filename);
  await create(nested.id, filename);
  await create(projects.id, filename + '.bak');
  await create('root', filename, 'folder');
  assert.deepEqual((await exact(filename)).items.map((hit) => hit.parentPath).sort(), [
    '/Exact search',
    '/Exact search/Nested',
  ]);
  assert.deepEqual(
    (await exact(filename, { parentId: projects.id })).items.map((hit) => hit.parentPath),
    ['/Exact search'],
  );
  assert.deepEqual((await exact('Exact-report.txt')).items, []);
  assert.deepEqual((await exact(filename, { parentId: 'root' })).items, []);

  const names = Array.from({ length: 12 }, (_, index) => `pre-${String(index).padStart(2, '0')}`);
  await Promise.all(names.map((name) => create(nested.id, name)));
  await create(nested.id, 'pre-!', 'folder');
  await create(nested.id, 'x-pre-');
  await create(nested.id, '%_!literal');
  await create(nested.id, 'abc!literal');
  assert.deepEqual(
    (await suggest('pre-')).map((hit) => hit.name),
    names.slice(0, 10),
  );
  assert.deepEqual(await suggest('pre-', { parentId: projects.id }), []);
  assert.deepEqual(
    (await suggest('%_!', { parentId: nested.id })).map((hit) => hit.name),
    ['%_!literal'],
  );
  assert.deepEqual(await suggest(''), []);
});

void test('preserves distinct names that differ only by spaces', async () => {
  const parent = await create('root', 'Space-sensitive names', 'folder');
  const singleSpace = 'report final.txt';
  const doubleSpace = 'report  final.txt';
  const single = await create(parent.id, singleSpace);
  const double = await create(parent.id, doubleSpace);
  assert.notEqual(single.id, double.id);
  assert.equal(single.name, singleSpace);
  assert.equal(double.name, doubleSpace);
  assert.deepEqual((await list(parent.id)).items, [double, single]);

  const singleHit = { ...single, parentPath: '/Space-sensitive names' };
  const doubleHit = { ...double, parentPath: '/Space-sensitive names' };
  const scopes: Record<string, string>[] = [{}, { parentId: parent.id }];
  for (const filters of scopes) {
    assert.deepEqual((await exact(singleSpace, filters)).items, [singleHit]);
    assert.deepEqual((await exact(doubleSpace, filters)).items, [doubleHit]);
    assert.deepEqual(await suggest('report ', filters), [doubleHit, singleHit]);
  }

  assert.equal((await remove(double.id)).status, 204);
  assert.deepEqual((await list(parent.id)).items, [single]);
  assert.deepEqual((await exact(doubleSpace)).items, []);
  assert.deepEqual(await suggest('report ', { parentId: parent.id }), [singleHit]);
});

void test('renames files and folders while preserving IDs, descendants, and search', async () => {
  const folder = await create('root', 'Rename drafts', 'folder');
  const file = await create(folder.id, 'rename-draft.txt');

  const renamedFile = { ...file, name: 'rename  final.txt' };
  const fileResponse = await rename(file.id, renamedFile.name);
  assert.equal(fileResponse.status, 200);
  assert.deepEqual(await fileResponse.json(), renamedFile);

  const renamedFolder = { ...folder, name: 'Renamed drafts' };
  const folderResponse = await rename(folder.id, renamedFolder.name);
  assert.equal(folderResponse.status, 200);
  assert.deepEqual(await folderResponse.json(), renamedFolder);

  const page = await list(folder.id);
  assert.deepEqual(page.folder, renamedFolder);
  assert.deepEqual(
    page.breadcrumbs.map((entry) => entry.name),
    ['Root', renamedFolder.name],
  );
  assert.deepEqual(page.items, [renamedFile]);
  assert.deepEqual((await exact(file.name)).items, []);
  const hit = { ...renamedFile, parentPath: '/' + renamedFolder.name };
  assert.deepEqual((await exact(renamedFile.name)).items, [hit]);
  assert.deepEqual(await suggest('rename  ', { parentId: folder.id }), [hit]);

  const repeated = await rename(file.id, renamedFile.name);
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), renamedFile);
});

void test('validates renames and enforces sibling uniqueness under concurrent requests', async () => {
  const parent = await create('root', 'Rename conflicts', 'folder');
  const file = await create(parent.id, 'rename-first');
  const folder = await create(parent.id, 'rename-second', 'folder');
  await expectError(await rename(file.id, folder.name), 409, 'DUPLICATE_NAME');
  await expectError(await rename(file.id, '..'), 400, 'INVALID_NAME');
  await expectError(await rename('bad-id', 'New name'), 400, 'INVALID_ID');
  await expectError(await rename(randomUUID(), 'New name'), 404, 'ENTRY_NOT_FOUND');
  await expectError(await rename('root', 'New root'), 409, 'ROOT_PROTECTED');
  await expectError(await rename(ROOT_ID, 'New root'), 409, 'ROOT_PROTECTED');
  assert.deepEqual((await list(parent.id)).items, [file, folder]);

  const attempts = await Promise.all([
    rename(file.id, 'rename-shared'),
    rename(folder.id, 'rename-shared'),
  ]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
  await expectError(
    attempts.find((response) => response.status === 409)!,
    409,
    'DUPLICATE_NAME',
  );
  assert.equal(
    (await list(parent.id)).items.filter((entry) => entry.name === 'rename-shared').length,
    1,
  );
});

void test('deletes files and subtrees atomically and protects the root', async () => {
  const survivor = await create('root', 'Keep after deletion', 'folder');
  const parent = await create('root', 'Deletion', 'folder');
  const nested = await create(parent.id, 'Nested', 'folder');
  const file = await create(nested.id, 'delete-one');
  const sibling = await create(nested.id, 'delete-two');
  assert.equal((await remove(file.id)).status, 204);
  assert.deepEqual((await list(nested.id)).items, [sibling]);
  const [creation, deletion] = await Promise.all([
    post(nested.id, 'delete-race'),
    remove(parent.id),
  ]);
  assert.ok([201, 404].includes(creation.status));
  assert.equal(deletion.status, 204);
  assert.deepEqual(await suggest('delete-'), []);
  assert.ok((await list('root')).items.some((entry) => entry.id === survivor.id));
  await expectError(await remove(nested.id), 404, 'ENTRY_NOT_FOUND');
  await expectError(await remove('root'), 409, 'ROOT_PROTECTED');
  await expectError(await remove(ROOT_ID), 409, 'ROOT_PROTECTED');
});

void test('enforces tree and name invariants for direct database writes', async () => {
  const parent = await create('root', 'Database invariants', 'folder');
  const file = await create(parent.id, 'existing.txt');

  async function expectRejectedWrite(
    sql: string,
    values: string[],
    code: string,
    constraint: string,
  ): Promise<void> {
    const client = await database!.connect();
    try {
      await client.query('BEGIN');
      await assert.rejects(client.query(sql, values), { code, constraint });
    } finally {
      try {
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    }
  }

  const insert = "INSERT INTO entries (id, parent_id, kind, name) VALUES ($1, $2, 'file', $3)";
  await expectRejectedWrite(
    insert,
    [randomUUID(), file.id, 'child'],
    '23503',
    'entries_folder_parent',
  );
  for (const name of ['.', '..', 'a/b', 'a\\b', '\u0085', '\u00a0\u3000\ufeff']) {
    await expectRejectedWrite(
      insert,
      [randomUUID(), parent.id, name],
      '23514',
      'entries_valid_name',
    );
  }
  await expectRejectedWrite(
    "UPDATE entries SET kind = 'file' WHERE id = $1",
    [parent.id],
    '23514',
    'entries_structure_immutable',
  );
  await expectRejectedWrite(
    'UPDATE entries SET parent_id = $1 WHERE id = $2',
    [file.id, parent.id],
    '23514',
    'entries_structure_immutable',
  );
  await expectRejectedWrite(
    "UPDATE entries SET name = 'Replacement' WHERE id = $1",
    [ROOT_ID],
    '23514',
    'entries_root_name',
  );
  await expectRejectedWrite(
    'DELETE FROM entries WHERE id IN ($1, $2)',
    [file.id, ROOT_ID],
    '23514',
    'entries_root_protected',
  );
  await expectRejectedWrite('TRUNCATE entries', [], '23514', 'entries_root_protected');

  const first = randomUUID();
  const second = randomUUID();
  await expectRejectedWrite(
    `INSERT INTO entries (id, parent_id, kind, name)
     VALUES ($1, $2, 'folder', 'First cycle node'), ($2, $1, 'folder', 'Second cycle node')`,
    [first, second],
    '23503',
    'entries_folder_parent',
  );
  assert.equal((await list('root')).folder.name, 'Root');
  assert.deepEqual((await list(parent.id)).items, [file]);
});

void test('cascades through a 100-folder chain and 1,000 sibling files', async () => {
  const parent = await create('root', 'Cascade fixture', 'folder');
  const ids = Array.from({ length: 100 }, () => randomUUID());
  await database!.query(
    `
    INSERT INTO entries (id, parent_id, kind, name)
    SELECT id, COALESCE(lag(id) OVER (ORDER BY depth), $2::uuid), 'folder', 'level-' || depth
    FROM unnest($1::uuid[]) WITH ORDINALITY AS chain(id, depth) ORDER BY depth
  `,
    [ids, parent.id],
  );
  await database!.query(
    `
    INSERT INTO entries (id, parent_id, kind, name)
    SELECT gen_random_uuid(), $1, 'file', 'cascade-file-' || i FROM generate_series(1, 1000) AS i
  `,
    [ids[99]],
  );
  assert.equal((await list(ids[99])).breadcrumbs.length, 102);
  assert.equal((await suggest('cascade-file-')).length, 10);
  assert.equal((await remove(parent.id)).status, 204);
  assert.deepEqual(await suggest('cascade-file-'), []);
  await expectError(await fetch(origin + children(ids[99])), 404, 'FOLDER_NOT_FOUND');
});

void test(
  'profiles scoped suggestions in a wide folder',
  { skip: process.env.BENCHMARK_SEARCH !== '1' },
  async (context) => {
    const parent = await create('root', 'Wide folder', 'folder');
    const other = await create('root', 'Other wide folder', 'folder');
    const client = await database!.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `
      INSERT INTO entries (id, parent_id, kind, name)
      SELECT gen_random_uuid(), $1::uuid, 'folder', 'shared-a-' || i FROM generate_series(1, 10000) AS i
      UNION ALL
      SELECT gen_random_uuid(), $1::uuid, 'file', 'shared-z-' || i FROM generate_series(1, 12) AS i
    `,
        [parent.id],
      );
      await client.query('ANALYZE entries');
      const query = prefixQuery('shared-', parent.id);
      await client.query('DROP INDEX IF EXISTS entries_files_parent_name_idx');
      const explain = 'EXPLAIN (ANALYZE, BUFFERS) ' + query.text;
      const baseline = await client.query<{ 'QUERY PLAN': string }>(explain, query.values);
      await client.query(
        `
      INSERT INTO entries (id, parent_id, kind, name)
      SELECT gen_random_uuid(), $1, 'file', 'shared-b-' || i FROM generate_series(1, 10000) AS i
    `,
        [other.id],
      );
      await client.query('ANALYZE entries');
      const overlapping = await client.query<{ 'QUERY PLAN': string }>(explain, query.values);
      await client.query(`
      CREATE INDEX entries_files_parent_name_idx ON entries (parent_id, name) WHERE kind = 'file'
    `);
      const indexed = await client.query<{ 'QUERY PLAN': string }>(explain, query.values);
      for (const [label, result] of [
        ['Existing indexes', baseline],
        ['Existing indexes with the same prefix in another folder', overlapping],
        ['Scoped file-only index with the same prefix in another folder', indexed],
      ] as const) {
        context.diagnostic(label + '\n' + result.rows.map((row) => row['QUERY PLAN']).join('\n'));
      }
      assert.deepEqual(
        (await client.query<{ name: string }>(query)).rows.map((row) => row.name),
        [1, 10, 11, 12, 2, 3, 4, 5, 6, 7].map((index) => `shared-z-${index}`),
      );
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  },
);
