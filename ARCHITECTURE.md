# File explorer architecture

The TypeScript Nx workspace uses Angular 22 and Express on Node.js 26. Express serves the UI and API on one origin in production. In development Angular proxies `/api` to Express. Docker Compose runs PostgreSQL 17 locally.

## Project structure

- `apps/web` and `apps/api` wire up their shells. `apps/web-e2e` exercises the browser flows.
- `libs/web` contains the Angular shell, HTTP client, UI styles, and explorer and search features.
- `libs/api` contains the Express shell, database access and migrations, HTTP helpers, logging, and file operations.
- `libs/shared/domain/files` holds types and validation rules. Nx lint rules enforce platform and layer boundaries.

## Brief project overview

- PostgreSQL stores `entries(id, parent_id, kind, name)` and enforces valid names, unique sibling names, folder-only parents, and root protection. A foreign key deletes subtrees atomically by cascade. The API also validates requests so callers receive specific business errors.
- `PATCH /api/entries/:id` takes `{ "name": "new name" }` and returns the renamed file or folder with HTTP 200. It uses the same name validation and 8 KiB JSON body limit as creation. The API returns HTTP 409 for a duplicate sibling name or an attempt to rename the root, and HTTP 404 if the entry is missing. IDs and parent links stay stable, so renamed folders keep their contents and existing URLs.
- Exact search is case-sensitive and includes the extension. **This folder** searches direct children. **All files** searches every depth.
- Listings and exact search use 50-item cursor pages. After a 200 ms typing pause, suggestions return up to 10 literal prefix matches in PostgreSQL’s `C` sort order. ID breaks ties across folders. File-only indexes support both search scopes at the cost of extra storage and write work.
- Entry writes return HTTP 400 for malformed bodies, 413 for bodies over the 8 KiB decoded limit, and 415 for unsupported media types, charsets, or content encodings. Scoped suggestions validate the folder even for an empty prefix. An empty prefix returns no matches once the scope is valid.

## Task scope and tradeoffs

- **Workspace.** Everyone with access can browse and create entries, and can rename or delete files and folders below the root. Files contain only names, and deletion is permanent. Uploads, move, sharing, and restore are outside the task scope.
- **Database.** An insert requires an existing parent folder, which PostgreSQL locks against deletion until the write finishes. An entry's ID, parent, and kind are immutable, so the tree cannot acquire cycles through ordinary writes. Direct imports must insert parents before their children. Migration `004` checks the existing tree and names in a transaction that takes a table lock. Repair invalid imported data before retrying a failed migration, and schedule the migration during a maintenance window for a large table. Resolving paths takes more work in deep trees, and deleting large subtrees can hold locks.
- **Pagination.** Each page is consistent on its own. Folder cursors follow name order, so concurrent renames can move an entry across a page boundary. When a later page returns an already loaded ID, the browser keeps the newer row in its new position. A name that moves behind the cursor may be skipped, and deleted rows can remain visible until the folder is reloaded. The browser keeps loaded rows in memory.
- **Accessibility.** Users can Tab to autocomplete suggestions. A combobox would add arrow-key navigation and let screen readers announce the active suggestion while focus stays in the search field.
- **Logging.** Each HTTP request receives an `X-Request-Id` that links the request log to service logs. API request logs include the method, route template, duration, and response status when available. Routine API responses and successful creates, renames, and deletes log at `info`. Successful probes, autocomplete requests, and listing and search result counts log at `debug`. API rejections, unavailable readiness checks, and client disconnects log at `warn`. Unexpected HTTP failures and database rollback failures log at `error`. `LOG_LEVEL` defaults to `info`. Logs include error codes and omit filenames, search terms, request bodies, and credentials. A durable audit trail and centralized error monitoring are production additions.
- **Capacity.** Run `BENCHMARK_SEARCH=1 npx nx run api:integration` with the test database configured. The benchmark compares PostgreSQL query plans and buffer reads for one scoped prefix query with and without the scoped index. The fixture includes 10,000 folders in the target folder and 10,000 similarly named files in a different folder. End-to-end throughput and latency under concurrent load need separate testing.

## Production changes

- **Authentication and authorization.** Require sign-in to verify who is making each request. Check workspace membership and permissions on every API operation, including autocomplete, so users can only see or change entries they’re allowed to access. Rate-limit requests to protect shared capacity.
- **Database integrity.** For multiple workspaces, add `workspace_id`, keep parent links within each workspace, enforce one root per workspace, and scope search indexes accordingly. If moves are added, validate the destination and preserve acyclicity when writes overlap.
- **Audit trail.** Keep an append-only record of creates, renames, deletes, and permission changes so incidents can be traced to a user and workspace. Record the actor, action, target ID, timestamp, and request ID. Commit successful change records with the corresponding database writes and limit who can read the audit trail.
- **Error monitoring and observability.** Centralize structured logs and use a tool such as Sentry to group Angular and Express exceptions and alert on regressions. Use request IDs to connect reports to logs. Strip filenames, search terms, request bodies, and credentials before sending telemetry. OpenTelemetry can add API and database metrics and traces as the app grows.
- **Capacity testing.** Measure p95 latency, connection waits, and delete lock duration under concurrent load. Cache folder paths if ancestor lookups dominate search time. Consider background deletion if cascades block other writes, and virtual scrolling if long listings slow the browser.
- **Storage and search as needs grow.** Keep names and parent links in `entries`. If uploads are added, store file contents in object storage and track versions in a related table when needed. A separate search index would need permission filtering and a way to handle stale results.
