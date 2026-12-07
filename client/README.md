# Company Brain desktop client

Electron client built with HTML, CSS, and JavaScript. Both screens retrieve records
from FastAPI and MariaDB:

- **Customers** lists organisation names, customer IDs, support emails, and sites.
  Search by full or partial organisation name or customer ID.
- **Devices** opens **Laptops**, listing device ID, manufacturer/model, owning
  customer name, and status, following the design concept's four-column list.
  Search by full or partial device ID; other fields are not searched. Active,
  in-repair, and retired laptops all remain visible. Serial number, OS, and site
  are returned by the API but reserved for the future record screen.

Search ignores case and surrounding whitespace. Clearing restores the full list.
Switching between screens preserves each query and cancels pending requests.
Both views use shared design tokens/components, the navy navigation rail, and
responsive icon navigation. Support guides remain disabled. Loading, no-results,
empty-list, and error/retry states are included. There is no mock data fallback.
Record-detail navigation is outside the list/search scope; rows are plain text.

## Setup

Requires Node.js **22.13+ (22.x) or 24+**, npm, and a graphical desktop session.
Internet access is needed to install dependencies and download Electron.
Start the API/database and initialise customer storage as described in the
[root README](../README.md). AWS credentials are not required.
To populate the laptop list, run `make db-migrate` and
`make import ONLY="customers laptops"` from the repository root. `make seed`
populates only customers; it does not create laptop records.

From the repository root:

```sh
cd client
npm ci
npm start
```

If using nvm, run `nvm install` and `nvm use` in `client/` first.

## Commands

Run from `client/`:

| Command | Purpose |
| --- | --- |
| `npm start` | Launch the app. |
| `npm run dev` | Launch with Developer Tools. |
| `npm run lint` | Check JavaScript with ESLint. |
| `npm run lint:fix` | Apply automatic lint fixes. |
| `npm test` | Test HTTP encoding, configuration, invalid responses, errors, timeouts, and cancellation. |
| `npm run test:ui` | Test listing/search in the actual Electron window against a running, seeded API. Requires a desktop session. |
| `npm run test:integration` | Start a disposable FastAPI/MariaDB stack, verify the full Electron workflow and outages, then remove the stack. Requires Docker and a desktop session. |

Add `-- --screenshots` to either UI command to save desktop and compact previews
in `test-results/customers/` and `test-results/laptops/` (ignored by Git).

## GitHub Actions

The [client workflow](../.github/workflows/client-checks.yml) runs for pull
requests targeting `main` and pushes to `main` that change `client/**`,
`compose.client-test.yaml`, or the client workflow itself. Updates to those PRs
also trigger it. Server-only changes do not trigger it.

It runs lint, JavaScript tests, and unattended Electron UI checks as separate jobs
on Ubuntu, using Node.js from `.nvmrc` and `npm ci`. The UI job uses
`test:integration` to start and seed a disposable FastAPI/MariaDB stack and remove
it afterward. Electron uses Xvfb with `--no-sandbox` for CI testing. View results
and failure logs in the PR's **Checks** tab or the repository's **Actions** tab.

## Client structure

```text
client/
├── .nvmrc                   # Node.js version for nvm
├── eslint.config.cjs        # JavaScript lint configuration
├── package.json
├── package-lock.json
├── tests/                   # Service and Electron UI checks
└── src/
    ├── main/main.cjs        # Electron lifecycle
    ├── main/window.cjs      # Shared production/test window setup
    ├── main/customers.cjs   # HTTP adapter and restricted customer IPC
    ├── main/laptops.cjs     # HTTP adapter and restricted laptop IPC
    ├── main/environment.cjs # Loads public client settings from the root .env
    ├── preload/preload.cjs  # Isolated bridge to the renderer
    └── renderer/
        ├── index.html      # Shared shell and content security policy
        ├── app.js          # Navigation, screen cleanup, and preserved searches
        ├── styles.css      # Layout using the supplied design concept
        ├── design-system/  # Shared design tokens and scoped components
        ├── screens/        # Customers and Laptops list/search views
        └── services/       # Cancellable customer and laptop bridge adapters
```

The main process and preload use CommonJS (`.cjs`); the renderer uses browser ES
modules. Add screens under `screens/` and mount them in `app.js` using the shared
`#screen` container. Call the current screen's cleanup function before navigating
away to cancel requests and remove listeners.

## Development

- Reload renderer changes with **Cmd+R** / **Ctrl+R**. Restart after main/preload changes.
- Dependencies are pinned. When updating them, include both `package.json` and
  `package-lock.json` in the change.
- For a blank page, run `npm run dev` and check the console. For a missing Electron
  binary, check the network connection and rerun `npm ci`.

The customer service exposes `list({ query, signal })`, returning a promise of
records with `customer_id`, `organisation_name`, `support_email`, and `site`.
The renderer adapter calls the preload bridge; the main process makes
`GET /customers` requests with the encoded `query` parameter. Requests time out
after 10 seconds, and a new search cancels its predecessor. HTTP errors, invalid
JSON/record shapes, and connection failures display the error/retry state.

The laptop service has the same `list({ query, signal })` interface and calls
`GET /laptops` through its restricted preload bridge. The main process validates
all eight required string fields and the three allowed statuses. Each laptop
search also retrieves `GET /customers` to resolve owning customer names from
current API data. Missing owners display their customer ID; failure of either
request displays an error and retry repeats both requests. Only the laptop request
receives the device-ID query. No client-side filtering changes API search semantics.

## API address

Electron automatically reads `COMPANY_BRAIN_API_URL` from the repository root
`.env`, using the same file you copy from `.env.example` for local setup:

```dotenv
API_PORT=8000
COMPANY_BRAIN_API_URL=http://127.0.0.1:8000
CLIENT_TEST_API_PORT=18007
```

Keep the API URL's local port in sync with `API_PORT`. HTTP and HTTPS base URLs
are supported, including a reverse proxy path prefix. Credentials, query strings,
and fragments are rejected. If `.env` or the setting is absent, the API URL
defaults to `http://127.0.0.1:8000`. Restart Electron after changing the value.

Shell environment values take precedence over `.env`, so you can select another
API for one launch. macOS/Linux:

```sh
COMPANY_BRAIN_API_URL=http://127.0.0.1:8001 npm start
```

Windows PowerShell:

```powershell
$env:COMPANY_BRAIN_API_URL = "http://127.0.0.1:8001"
npm start
```

For a hosted environment, use its HTTPS API base URL instead. The client loads
only `COMPANY_BRAIN_API_URL` and `CLIENT_TEST_API_PORT` from the shared `.env`;
database credentials and internal test switches are not loaded by the client.
The file path is resolved from the client source, independent of the shell's
working directory.
If the API or database is unavailable, the view preserves the query, displays
**Unable to load customers**, and offers **Try again**. An empty successful
response displays **No matching customers** (or **No customers yet** for the full
listing).
The Laptops view uses **Unable to load laptops**, **No matching laptops**, and
**No laptops yet**, with **Try again**, **Clear search**, or **Refresh** as appropriate.

## Verify the complete workflow

```sh
npm run lint
npm test
npm run test:integration -- --screenshots
```

The integration command uses `compose.client-test.yaml`, a separate tmpfs MariaDB
database, and host API port **18007**. Set `CLIENT_TEST_API_PORT` in the root
`.env` or shell environment to use another free port. It never uses the development database. The check seeds three demo
records and inserts a fourth record only in MariaDB to prove that the rendered
records come from storage. It verifies organisation and ID searches, partial and
Unicode queries, loading, no matches, clearing/focus, safe rendering, stopping and
restarting FastAPI, database failure (HTTP 503), retry, an empty database, refresh,
and the desktop/compact layouts. It removes its containers and network on exit.

Laptop checks import the 12 supplied laptop records into the disposable database
and insert an additional database-only laptop. They verify the four displayed
columns and owner names, all statuses, full/partial/mixed-case device-ID searches,
literal wildcard and Unicode IDs, both clearing actions, loading, no results,
empty storage/refresh, API and database outages/retry, navigation cleanup, preserved
queries, safe rendering, stale-response protection, and both window sizes.
The sample-data directory is mounted read-only only in this test stack.

`npm run test:ui` uses `COMPANY_BRAIN_API_URL` and expects the three development
customers and 12 imported sample laptops; it does not stop or change that
API/database. Outage, empty-database, and storage-only-record checks run only
through `test:integration`.

Transport tests also start a local HTTP server to verify malformed responses,
HTTP failures, URL encoding, cancellation, and timeout without replacing the
production adapter. Configuration tests verify `.env` loading, shell overrides,
missing-file fallback, and loading only public client settings.

## Security

- Context isolation and renderer sandboxing are enabled; renderer Node.js access
  is disabled.
- The preload exposes `window.desktop.electronVersion` and list/cancel operations
  for customers and laptops. The main process validates IPC arguments and accepts
  requests only from that window's main frame. API destinations are configured in
  the main process, never supplied by renderer calls. Raw IPC and Node APIs remain
  private.
- The content security policy in `src/renderer/index.html` restricts scripts and
  styles to local files and blocks inline scripts/styles. Keep these in external files.
- Renderer network requests remain blocked by `connect-src 'none'`. HTTP requests
  run in the main process, so no renderer CORS exception or broad CSP network
  permission is needed. Requests reject redirects.
- Page navigation and popup windows are blocked by the main process.
