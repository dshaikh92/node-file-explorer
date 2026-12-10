import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, readCursor, toPage } from './index.js';

const scope = 'children:folder';
const validLast = (value: string): boolean => value.startsWith('file-');
const rows = Array.from({ length: 51 }, (_, index) => ({ name: `file-${index}` }));
const key = (row: (typeof rows)[number]): string => row.name;
const invalidCursor = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 400 && error.code === 'INVALID_CURSOR';

void test('returns empty and full pages without a cursor when there are no more rows', () => {
  assert.deepEqual(toPage([], scope, key), { items: [], nextCursor: null });
  const full = rows.slice(0, 50);
  assert.deepEqual(toPage(full, scope, key), { items: full, nextCursor: null });
  assert.equal(readCursor(undefined, scope, validLast), null);
});

void test('uses the last visible row as the cursor when an extra row exists', () => {
  const page = toPage(rows, scope, key);
  assert.deepEqual(page.items, rows.slice(0, 50));
  assert.ok(page.nextCursor);
  assert.equal(readCursor(page.nextCursor, scope, validLast), 'file-49');
  assert.throws(() => readCursor(page.nextCursor, 'children:other', validLast), invalidCursor);
});

void test('rejects malformed, noncanonical, and invalid-position cursors', () => {
  const page = toPage(rows, scope, key);
  assert.ok(page.nextCursor);
  assert.throws(() => readCursor('!', scope, validLast), invalidCursor);
  assert.throws(() => readCursor([page.nextCursor], scope, validLast), invalidCursor);
  assert.throws(() => readCursor(page.nextCursor + '=', scope, validLast), invalidCursor);
  assert.throws(() => readCursor(page.nextCursor, scope, () => false), invalidCursor);
});
