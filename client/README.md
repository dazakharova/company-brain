# Company Brain desktop client

Electron client built with HTML, CSS, and JavaScript. All list screens retrieve
records from FastAPI and MariaDB:

- **Customers** lists organisation names, customer IDs, support emails, and sites.
  Search by full or partial organisation name or customer ID. Click anywhere on a
  customer row to open its details; keyboard users can focus the organisation name
  and press Enter. The detail page shows its name, ID, support email, site, and
  associated laptops from `GET /customers/{customer_id}`. Click a laptop row or
  focus its device-ID link and press Enter to open that laptop's details.
  The laptop's back button returns to this customer and displays its name.
  Below the laptops, the page lists the customer's **support agreements**
  (`GET /customers/{customer_id}/agreements`: title, agreement ID, support plan,
  validity period, and a Current/Expired/Upcoming label; only the agreement the
  API reports as `is_current` is highlighted) and **support tickets**
  (`GET /customers/{customer_id}/tickets`, newest first: title, ticket ID, status,
  opening time in local time, linked laptop or **No laptop**, and the resolution).
  Click a ticket row or focus its title and press Enter to open its details
  (`GET /tickets/{ticket_id}`): title, ID, status, opened time, description,
  linked laptop or **No laptop**, and resolution when present. Tickets also open
  from the laptop's support tickets table. **Back** returns to the originating
  customer or laptop, including after reload and browser Back/Forward. Laptop IDs
  link to the laptop page only in ticket details; the ticket table shows plain
  laptop IDs so clicking anywhere on the row opens the ticket.
  Ticket details have loading, not-found, and connection-error states with
  **Try again**; tickets without a laptop remain accessible from the customer.
  **Open PDF** opens an agreement's PDF in the system PDF viewer (see Security).
- **Devices** opens **Laptops**, listing device ID, manufacturer/model, owning
  customer name, and status, following the design concept's four-column list.
  Search by full or partial device ID; other fields are not searched. Active,
  in-repair, and retired laptops all remain visible. Serial number, OS, and site
  are returned by the API but reserved for the future laptop record screen.
- **Support guides** searches published guide titles and Markdown content through
  FastAPI. Open a result to read its title, revision dates and formatted content;
  **Back to search results** restores the query. Relative guide links stay in the
  app; HTTP(S) and email links use the system browser or mail app. Missing guides,
  broken links, empty results and API failures have explicit recovery states.

Search ignores case and surrounding whitespace. Clearing restores the full list.
Switching between screens and returning from a customer preserves each list's
query and cancels pending requests. Browser Back/Forward and direct customer
routes (`#customers/CUST-002`) are supported. All views use shared design
components, the navy navigation rail, and responsive icon navigation.
Loading, no-results, empty-list, and error/retry states are included. On the
customer page, agreements and tickets load after the customer, each with its own
loading, empty, and error/retry state, so a failing section never hides the
customer or the other section. There is no mock data fallback.

## Setup

For installation without development tools and private macOS/Windows test builds,
see [Desktop packaging](../docs/desktop-packaging.md) and the
[main README installation steps](../README.md#install-the-desktop-app-for-testing).

Requires Node.js **22.13+ (22.x) or 24+**, npm, and a graphical desktop session.
Internet access is needed to install dependencies and download Electron.
Start the API/database and initialise customer storage as described in the
[root README](../README.md). AWS credentials are not required.
To populate the lists, run `make db-migrate` and
`make import ONLY="customers laptops agreements tickets guides"` from the repository
root. `make seed` populates only customers; it does not create laptop records,
agreements or tickets.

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
| `npm run dist:mac` | Build an ad-hoc signed Apple Silicon DMG and ZIP on macOS. |
| `npm run dist:win` | Build an unsigned Windows x64 installer and portable ZIP. |
| `npm run test:package` | Inspect and test the actual packaged app on its target platform with disposable local fixtures. |
| `npm run test:package -- --deployed` | Read-only packaged workflow checks against the deployed HTTPS backend. |
| `npm run test:package -- --deployed --require-pdf-viewer` | Also require the system PDF viewer to accept an agreement downloaded by the packaged app. |
| `npm run test:backend` | Check deployed API endpoints and bundled certificate trust in Electron. |
| `npm run lint` | Check JavaScript with ESLint. |
| `npm run lint:fix` | Apply automatic lint fixes. |
| `npm test` | Test HTTP encoding, configuration, record, agreement, and ticket validation, PDF download checks and temporary files, IPC restrictions, guide links, errors, timeouts, and cancellation. |
| `npm run test:ui` | Test customer (with agreements and tickets), laptop and guide workflows in Electron against a running API with imported samples. Requires a desktop session. |
| `npm run test:tickets` | Test ticket details, laptop links, return navigation, keyboard access, loading, missing records and retry in the real Electron window against local HTTP fixtures. Requires a desktop session, but no running API or database. |
| `npm run test:integration` | Start a disposable FastAPI/MariaDB stack, verify the full Electron workflow and outages, then remove the stack. Requires Docker and a desktop session. |

Add `-- --screenshots` to either UI command to save desktop and compact previews
of customer views in `test-results/customers/`, laptops in `test-results/laptops/`,
and guide search/reader views in `test-results/guides/` (ignored by Git).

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
    ├── main/agreements.cjs  # Agreement PDF download, temporary file, and viewer IPC
    ├── main/records.cjs     # Customer detail transport, validation, and IPC lifecycle
    ├── main/environment.cjs # Loads public client settings from the root .env
    ├── preload/preload.cjs  # Isolated bridge to the renderer
    └── renderer/
        ├── index.html      # Shared shell and content security policy
        ├── app.js          # Navigation, record routing, cleanup, and retained searches
        ├── styles.css      # Layout using the supplied design concept
        ├── design-system/  # Shared design tokens and scoped components
        ├── screens/customers.js
        ├── screens/customer.js
        ├── screens/record.js # Record page and per-section loading, retry, and cleanup
        ├── screens/laptops.js
        └── services/       # Cancellable customer, laptop and guide bridge adapters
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
It also exposes `get({ customerId, signal })`, returning those fields plus
`laptops`, and returns `null` only for HTTP 404. An existing customer without laptops
displays **No laptops assigned to this customer.** Unknown customers display
**Customer not found**, with navigation back to Customers. Connection,
database, and invalid-response errors display a retry action; they never become
empty laptop lists. Detail navigation cancels requests and ignores late responses.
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

The customer records service (`services/customer-records.js`) exposes
`agreements({ customerId, signal })` and `tickets({ customerId, signal })`, which
return arrays or `null` for an unknown customer, and
`openAgreementPdf({ agreementId, signal })`. The main process checks that every
agreement and ticket belongs to the requested customer, that dates are valid,
and that statuses are `open` or `resolved`; anything else displays
**Unable to load support agreements** or **Unable to load support tickets**
with **Try again**. Empty lists display **No support agreements for this
customer.** and **No support tickets for this customer.** A failed PDF opens
nothing and displays **Unable to open the PDF for <ID>. Try again.**

Open a laptop by clicking its row or pressing Enter on its device-ID link.
Details retrieve `GET /laptops/{device_id}` and its owning customer through the API,
show all eight device fields, and link to that customer. Back to laptops preserves
the search when opened from the laptop list; opening from a customer instead offers
**Back to <customer name>**. Direct laptop links return to the laptop list.
Unknown devices show **Laptop not found**; API, owner-lookup, and invalid
response failures offer **Try again**. Navigation cancels pending detail requests.
Below the owning customer, **Support tickets** lists the tickets linked to this
laptop (`GET /laptops/{device_id}/tickets`, newest first) in the same table as on
the customer page, without the Laptop column. The main process accepts only tickets
whose `device_id` is exactly this laptop. The section has its own loading state,
**No support tickets for this laptop.**, and **Unable to load support tickets**
with **Try again**; a ticket failure never hides the laptop details.
The integration command below also verifies this workflow and both window sizes.

## API address

**Installed packages** default to `https://vamk.net:33001`. An optional
`COMPANY_BRAIN_API_URL` environment variable overrides the address for that launch.
Packages do not read the repository `.env` or save an API address in the user profile.
See [packaged configuration and certificate trust](../docs/desktop-packaging.md#backend-configuration).

**Source launches** (`npm start`) automatically read `COMPANY_BRAIN_API_URL` from the repository root
`.env`, using the same file you copy from `.env.example` for local setup:

```dotenv
API_PORT=8000
COMPANY_BRAIN_API_URL=http://127.0.0.1:8000
CLIENT_TEST_API_PORT=18007
```

Keep the API URL's local port in sync with `API_PORT`. HTTP and HTTPS base URLs
are supported, including a reverse proxy path prefix. Credentials, query strings,
and fragments are rejected. If `.env` or the setting is absent, the API URL
defaults to `http://127.0.0.1:8000`. Restart Electron after changing `.env`.
Source launches use a separate **Company Brain Development** cache/profile.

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
The public certificate for `https://vamk.net:33001` is trusted automatically by
the production transport in source and packaged launches. No `NODE_EXTRA_CA_CERTS`
is needed. Trust is scoped to that exact origin; other HTTPS servers must have
normally trusted certificates. Never disable TLS verification.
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
database, and host API port **18007**. It also imports the sample agreements and
tickets and serves the sample PDFs read-only, then checks West Quay's two
agreements (only the one valid today marked current), its three tickets, and
that the PDF download returns the stored file unchanged. It does not launch a
PDF viewer; open a PDF manually to check that step. Set `CLIENT_TEST_API_PORT` in the root
`.env` or shell environment to use another free port. It never uses the development
database. The check seeds three demo customers, imports the 12 supplied sample
laptops, and inserts a fourth customer only in MariaDB to prove that the rendered
records come from storage. It verifies organisation and ID searches, partial and
Unicode queries, loading, no matches, clearing/focus, safe rendering, stopping and
restarting FastAPI, database failure (HTTP 503), retry, an empty database, refresh,
and the desktop/compact layouts. Customer detail checks cover agreed fields,
exact laptop associations, whole-row clicks, keyboard navigation,
Back/Forward, preserved searches, unknown customers, malformed routes, laptop-free customers,
API/database errors, retry, and stale-response cleanup. It removes its containers
and network on exit.

Laptop checks import the 12 supplied laptop records into the disposable database
and insert an additional database-only laptop. They verify the four displayed
columns and owner names, all statuses, full/partial/mixed-case device-ID searches,
literal wildcard and Unicode IDs, both clearing actions, loading, no results,
empty storage/refresh, API and database outages/retry, navigation cleanup, preserved
queries, safe rendering, stale-response protection, and both window sizes.
On the laptop page they check that LT-1042 lists its two imported tickets newest
first and that LT-1033 shows the empty message.
The sample-data directory is mounted read-only only in this test stack.

Support guides has an **Effective on (UTC)** date selector and a **Today** button.
The date persists through readers, relative links and return navigation. Past dates
include effective archived revisions; drafts are always excluded. For scenario 3,
select `2026-11-12` and search `loan` or `Office A`, then select Today for Office B.

Guide checks verify historical/current policy search, revision metadata, Markdown rendering,
loan-policy → after-hours navigation, retained results, safe HTML/link handling,
missing targets, API recovery and request cleanup. The disposable tests also
exercise stored lists, heading links and the restricted external-link opener.

`npm run test:ui` uses `COMPANY_BRAIN_API_URL` and expects the three development
customers, 12 sample laptops and six published guides; it does not stop or change that
API/database. Outage, empty-database, and storage-only-record checks run only
through `test:integration`.

Transport tests also start a local HTTP server to verify malformed responses,
HTTP failures, URL encoding, cancellation, and timeout without replacing the
production adapter. Configuration tests verify `.env` loading, shell overrides,
missing-file fallback, and loading only public client settings.

## Security

- Context isolation and renderer sandboxing are enabled; renderer Node.js access
  is disabled.
- The preload exposes `window.desktop.electronVersion`, customer list/get/cancel,
  laptop list/get/cancel, and guide list/get/by-path/cancel/link operations. The main
  process validates IPC arguments and accepts requests only from that window's
  main frame. API destinations are configured in
  the main process, never supplied by renderer calls. Raw IPC and Node APIs remain
  private.
- The content security policy in `src/renderer/index.html` restricts scripts and
  styles to local files and blocks inline scripts/styles. Keep these in external files.
- Renderer network requests remain blocked by `connect-src 'none'`. HTTP requests
  run in the main process, so no renderer CORS exception or broad CSP network
  permission is needed. Requests reject redirects.
- Page navigation and popup windows are blocked by the main process.
- Agreement PDFs: the renderer sends only the agreement ID. The main process
  builds `GET /agreements/{agreement_id}/pdf` from `COMPANY_BRAIN_API_URL`,
  rejects redirects, and accepts only `application/pdf` responses that start
  with `%PDF-` and are at most 20 MB. It writes the file to a private temporary
  folder (mode 0700, file 0600). The file name does not trust the ID:
  `agreement-<ID with everything except letters, digits, ., _, - replaced by _,
  at most 40 characters>-<first 8 hex characters of SHA-256 of the original
  ID>.pdf`, so IDs with spaces or umlauts still open and similar IDs never share
  a file. The API request keeps the original ID. The app opens the file with
  `shell.openPath`, so the PDF is parsed by the system viewer, not by the app. The folder is removed when the
  app quits; a viewer that is still open keeps its own copy. The renderer only
  learns whether opening succeeded.
- Guide Markdown uses pinned Marked and DOMPurify dependencies with a formatting
  allowlist. Scripts, active HTML and event handlers are removed. Only validated
  HTTP(S)/mailto links can reach the system opener; guide paths go to FastAPI.
