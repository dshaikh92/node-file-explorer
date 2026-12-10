# Node File Explorer

A browser-based file explorer built with Angular 22, Express, TypeScript, and PostgreSQL in an Nx workspace.

- Browse and create nested folders and name-only files.
- Rename a file or folder from its row in **Contents**. Enter the new name and choose **Save name**.
- Search for a case-sensitive exact filename among the current folder’s direct children or across all files.
- Get up to 10 prefix suggestions as you type.
- Delete files and folders, including a folder’s contents.

## Setup

Use Node.js 26 and PostgreSQL. If you use nvm, run `nvm install` from the repository root to install and select the version pinned in `.nvmrc`. Docker Compose runs only PostgreSQL. The web app and API run on the host.

```sh
npm ci
cp .env.example .env
docker compose up -d --wait db
npx nx run api:migrate
```

With an existing PostgreSQL server, create a database, set `DATABASE_URL` in `.env`, and skip the Compose command. The PostgreSQL role must be able to create the schema objects. Migrations create those objects and seed the root folder.

## Run or deploy

After setup, build and start the app from the repository root. The build and migration steps use the full `npm ci` install, including development dependencies.

```sh
npm run build
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Express serves the UI and API on the same origin. On a deployment host, run migrations with a schema-owner role and supply `DATABASE_URL` for a runtime role with schema usage and `SELECT`, `INSERT`, `DELETE`, and `UPDATE (name)` on `entries`. Keep the API reachable only by the authenticated HTTPS proxy when offering remote access. Use `API_HOST` and `API_PORT` to set the listen address and `/api/ready` to check database readiness.

## Development and debug

Run `npm run dev` for live reload at [http://127.0.0.1:4200](http://127.0.0.1:4200). Stop it before running the compiled debug app.

```sh
npm run build:debug
npm run debug
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) for the UI and attach a Node debugger to `127.0.0.1:9229`. Both builds in debug mode include source maps.

## Tests

```sh
npx playwright install chromium
npm test
```

The test command runs lint, type checks, unit tests, PostgreSQL integration tests, and Playwright. Set `TEST_DATABASE_URL` or `DATABASE_URL` to a local PostgreSQL role with permission to create test databases.

The exercise uses one shared workspace with name-only files and permanent deletion. Anyone who can reach the API can modify that workspace. Later pages can reflect concurrent changes. Reload the folder for a fresh view after those changes. See the [architecture, tradeoffs, and production plan](./ARCHITECTURE.md#task-scope-and-tradeoffs) for database guarantees and the optional search benchmark.
