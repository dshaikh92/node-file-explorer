import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page, Route } from '@playwright/test';
import type { Entry, EntryKind } from '@file-explorer/shared/domain/files';
import type { Pool } from 'pg';
import { createPool, migrate } from '@file-explorer/api/core/database';
import { createApp } from '@file-explorer/api/shell';

const databaseName = `file_explorer_e2e_${randomUUID().replaceAll('-', '')}`;
let admin: Pool | undefined;
let database: Pool | undefined;
let databaseCreated = false;
let server: Server | undefined;
let origin: string;

test.beforeAll(async () => {
  const configuredUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!configuredUrl)
    throw new Error('Set TEST_DATABASE_URL or DATABASE_URL for local PostgreSQL.');
  const url = new URL(configuredUrl);
  admin = createPool(url.href);
  await admin.query(`CREATE DATABASE "${databaseName}" TEMPLATE template0 ENCODING 'UTF8'`);
  databaseCreated = true;
  process.stdout.write(`Browser test database: ${databaseName}\n`);
  url.pathname = `/${databaseName}`;
  database = createPool(url.href);
  await migrate(database);
  server = createApp(database, resolve('dist/apps/web/browser')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  try {
    if (server?.listening)
      await new Promise<void>((done, reject) => {
        server!.close((error) => (error ? reject(error) : done()));
      });
  } finally {
    try {
      await database?.end();
      if (databaseCreated) await admin?.query(`DROP DATABASE "${databaseName}"`);
    } finally {
      await admin?.end();
    }
  }
});

async function createFromForm(page: Page, name: string, kind: EntryKind = 'folder'): Promise<void> {
  await page.getByLabel('Entry type').selectOption(kind);
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
}

async function seed(
  request: APIRequestContext,
  parent: string,
  name: string,
  kind: EntryKind,
): Promise<Entry> {
  const response = await request.post(`${origin}/api/folders/${parent}/children`, {
    data: { name, kind },
  });
  expect(response.status()).toBe(201);
  return response.json() as Promise<Entry>;
}

test('creates nested folders and files, searches both scopes, and confirms recursive deletion', async ({
  page,
}) => {
  await page.goto(origin);
  await expect(page).toHaveURL(/\/folders\/root$/);
  await expect(page.getByRole('heading', { name: 'Root', exact: true })).toBeVisible();
  await createFromForm(page, 'Projects');
  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await createFromForm(page, '2026');
  await expect(page.getByRole('link', { name: '2026', exact: true })).toBeVisible();
  await createFromForm(page, 'report.txt', 'file');
  await expect(
    page.getByRole('region', { name: 'Contents' }).getByText('report.txt'),
  ).toBeVisible();
  await createFromForm(page, 'report.txt', 'file');
  await expect(page.getByRole('alert')).toContainText('already contains');
  await page.getByRole('link', { name: '2026', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: '2026', exact: true })).toBeVisible();
  await createFromForm(page, 'report.txt', 'file');
  await expect(
    page.getByRole('region', { name: 'Contents' }).getByText('report.txt'),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Projects' })
    .click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();

  const filename = page.getByLabel('Filename');
  const scope = page.getByLabel('Search scope');
  const search = page.getByRole('button', { name: 'Search', exact: true });
  const results = page.getByRole('list', { name: 'Search results' }).getByRole('listitem');
  await filename.fill('report.txt');
  await scope.selectOption('folder');
  await search.click();
  await expect(results).toHaveCount(1);
  await scope.selectOption('all');
  await search.click();
  await expect(results).toHaveCount(2);

  const deleteFolder = page.getByRole('button', { name: 'Delete 2026' });
  await deleteFolder.click();
  await expect(
    page.getByText('All files and folders inside it will also be deleted.'),
  ).toBeVisible();
  const cancel = page.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await cancel.press('Escape');
  await expect(deleteFolder).toBeFocused();
  await expect(page.getByRole('link', { name: '2026', exact: true })).toBeVisible();
  await deleteFolder.click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('/Projects');
  await expect(page.getByRole('link', { name: '2026', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Delete report.txt' }).click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(page.getByText('No matching files.')).toBeVisible();
});

test('validates new folder and file names while editing', async ({ page, request }) => {
  const parent = await seed(request, 'root', 'Name validation', 'folder');
  await page.goto(`${origin}/folders/${parent.id}`);
  const name = page.getByLabel('Name', { exact: true });
  const create = page.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeDisabled();
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');

  await name.pressSequentially('draft/');
  await expect(name).toHaveAccessibleDescription('Names cannot contain slashes or backslashes.');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(create).toBeDisabled();

  await name.press('Backspace');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole('link', { name: 'draft', exact: true })).toBeVisible();

  await page.getByLabel('Entry type').selectOption('file');
  await name.fill('..');
  await expect(name).toHaveAccessibleDescription('Names cannot be a single dot or two dots.');
  await name.fill('a'.repeat(256));
  await expect(name).toHaveAccessibleDescription('Use 255 characters or fewer.');
  await name.fill('   ');
  await expect(name).toHaveAccessibleDescription('Enter a name.');
  await expect(create).toBeDisabled();

  await name.fill('report.txt');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await create.click();
  await expect(page.getByText('report.txt', { exact: true })).toBeVisible();
});

test('renames files and folders from Contents and refreshes search results', async ({
  page,
  request,
}) => {
  const parent = await seed(request, 'root', 'Rename browser entries', 'folder');
  const folder = await seed(request, parent.id, 'Draft folder', 'folder');
  await seed(request, parent.id, 'draft.txt', 'file');
  await seed(request, parent.id, 'taken.txt', 'file');
  await seed(request, folder.id, 'nested.txt', 'file');
  await page.goto(`${origin}/folders/${parent.id}`);

  const filename = page.getByLabel('Filename');
  const search = page.getByRole('button', { name: 'Search', exact: true });
  const results = page.getByRole('list', { name: 'Search results' });
  await filename.fill('draft.txt');
  await search.click();
  await expect(results).toContainText('draft.txt');

  const renameFile = page.getByRole('button', { name: 'Rename draft.txt', exact: true });
  const name = page.getByLabel('New name', { exact: true });
  const save = page.getByRole('button', { name: 'Save name', exact: true });
  await renameFile.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('draft.txt');
  await expect(save).toBeDisabled();
  await name.fill('bad/name');
  await expect(name).toHaveAccessibleDescription('Names cannot contain slashes or backslashes.');
  await expect(save).toBeDisabled();
  await name.press('Escape');
  await expect(renameFile).toBeFocused();
  await expect(name).toHaveCount(0);

  await renameFile.click();
  await name.fill('taken.txt');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('already contains');
  await expect(name).toHaveValue('taken.txt');
  await name.fill('final.txt');
  await save.click();
  await expect(page.getByRole('button', { name: 'Rename final.txt', exact: true })).toBeVisible();
  await expect(page.getByText('No matching files.')).toBeVisible();
  await filename.fill('final.txt');
  await search.click();
  await expect(results).toContainText('final.txt');

  await page.getByRole('button', { name: 'Rename Draft folder', exact: true }).click();
  await name.fill('Final folder');
  await save.click();
  await page.getByRole('link', { name: 'Final folder', exact: true }).click();
  await expect(page).toHaveURL(`${origin}/folders/${folder.id}`);
  await expect(page.getByRole('heading', { name: 'Final folder', exact: true })).toBeVisible();
  await expect(page.getByText('nested.txt', { exact: true })).toBeVisible();
});

test('preserves filename spaces when browsing, searching, and deleting', async ({
  page,
  request,
}) => {
  const folder = await seed(request, 'root', 'Space  sensitive', 'folder');
  const singleSpace = 'report final.txt';
  const doubleSpace = 'report  final.txt';
  await seed(request, folder.id, singleSpace, 'file');
  await seed(request, folder.id, doubleSpace, 'file');
  await page.goto(`${origin}/folders/${folder.id}`);

  const rows = page.getByRole('region', { name: 'Contents' }).getByRole('listitem');
  const names = rows.locator('.entry-text > :first-child');
  await expect.poll(() => names.allInnerTexts()).toEqual([doubleSpace, singleSpace]);
  expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe(folder.name);
  expect(
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .locator('[aria-current]')
      .innerText(),
  ).toBe(folder.name);

  const filename = page.getByLabel('Filename');
  await page.getByLabel('Search scope').selectOption('folder');
  await filename.fill('report');
  const suggestions = page.getByRole('list', { name: 'Suggestions' });
  await expect
    .poll(() => suggestions.locator('strong').allInnerTexts())
    .toEqual([doubleSpace, singleSpace]);
  await suggestions.getByRole('button').first().click();
  expect(await page.locator('.selected-hit strong').innerText()).toBe(doubleSpace);
  expect(await page.locator('.selected-hit small').innerText()).toBe('/' + folder.name);

  await rows
    .first()
    .getByRole('button', { name: /^Delete / })
    .click();
  expect(await page.getByRole('heading', { level: 3 }).innerText()).toBe(`Delete ${doubleSpace}?`);
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect.poll(() => names.allInnerTexts()).toEqual([singleSpace]);

  const search = page.getByRole('button', { name: 'Search', exact: true });
  await filename.fill(doubleSpace);
  await search.click();
  await expect(page.getByText('No matching files.')).toBeVisible();
  await filename.fill(singleSpace);
  await search.click();
  const results = page.getByRole('list', { name: 'Search results' });
  await expect.poll(() => results.locator('strong').allInnerTexts()).toEqual([singleSpace]);
  expect(await results.locator('small').innerText()).toBe('/' + folder.name);
});

test('paginates a folder and selects a suggestion beyond the first page', async ({
  page,
  request,
}) => {
  const parent = await seed(request, 'root', 'Long listing', 'folder');
  for (let index = 0; index < 51; index++) {
    await seed(request, parent.id, `page-${String(index).padStart(2, '0')}.txt`, 'file');
  }
  await seed(request, parent.id, 'z-target.txt', 'file');
  await page.goto(`${origin}/folders/root`);
  await page.getByLabel('Filename').fill('z-t');
  await page
    .getByRole('list', { name: 'Suggestions' })
    .getByRole('button', { name: /z-target.txt/ })
    .click();
  await expect(page.getByText('/Long listing', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open folder' }).click();
  const contents = page.getByRole('region', { name: 'Contents' });
  await expect(contents.getByRole('listitem')).toHaveCount(50);
  await expect(contents.getByText('z-target.txt', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load more entries' }).click();
  await expect(contents.getByText('z-target.txt', { exact: true })).toBeVisible();
  expect((await request.delete(`${origin}/api/entries/${parent.id}`)).status()).toBe(204);
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText('Folder not found.');
  await page.getByRole('link', { name: 'Back to root' }).click();
  await expect(page.getByRole('heading', { name: 'Root', exact: true })).toBeVisible();
});

test('shows a single row when another client renames an entry across the page boundary', async ({
  page,
  request,
}) => {
  const folder = await seed(request, 'root', 'Concurrent rename listing', 'folder');
  const original = await seed(request, folder.id, 'item-00.txt', 'file');
  await Promise.all(
    Array.from({ length: 51 }, (_, index) =>
      seed(request, folder.id, `item-${String(index + 1).padStart(2, '0')}.txt`, 'file'),
    ),
  );
  await page.goto(`${origin}/folders/${folder.id}`);

  const contents = page.getByRole('region', { name: 'Contents' });
  const rows = contents.getByRole('listitem');
  const oldName = contents.getByText('item-00.txt', { exact: true });
  await expect(rows).toHaveCount(50);
  await expect(oldName).toBeVisible();

  const renamed = await request.patch(`${origin}/api/entries/${original.id}`, {
    data: { name: 'zz-renamed.txt' },
  });
  expect(renamed.status()).toBe(200);
  await contents.getByRole('button', { name: 'Load more entries' }).click();

  await expect(rows.last()).toContainText('zz-renamed.txt');
  await expect(rows).toHaveCount(52);
  await expect(oldName).toHaveCount(0);
});

test('keeps new suggestions when a request for the previous input and scope arrives late', async ({
  page,
  request,
}) => {
  const folder = await seed(request, 'root', 'Suggestion scope', 'folder');
  const staleFile = await seed(request, folder.id, 'stale.txt', 'file');
  await seed(request, folder.id, 'fresh.txt', 'file');
  await seed(request, 'root', 'fresh-root.txt', 'file');
  const staleRequest = Promise.withResolvers<Route>();
  await page.route(/\/api\/files\/suggestions\?prefix=sta$/, staleRequest.resolve);
  await page.goto(`${origin}/folders/${folder.id}`);
  const filename = page.getByLabel('Filename');
  await filename.fill('sta');
  const route = await staleRequest.promise;
  await page.getByLabel('Search scope').selectOption('folder');
  await filename.fill('fre');
  const suggestions = page.getByRole('list', { name: 'Suggestions' });
  await expect(suggestions.getByRole('button')).toHaveCount(1);
  await expect(suggestions.getByRole('button')).toContainText('fresh.txt');
  // The client may have cancelled this route before the delayed response is released.
  await route
    .fulfill({ json: [{ ...staleFile, parentPath: '/Suggestion scope' }] })
    .catch(() => undefined);
  await expect(suggestions.getByRole('button')).toContainText('fresh.txt');
  await filename.clear();
  await expect(suggestions).toHaveCount(0);
});
