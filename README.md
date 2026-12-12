# Company Brain

## Install the desktop app for testing

These packages are for private project testing. **First obtain or build a package
using one of the options below, then follow the installation steps for your OS.**
Building generates the DMG/EXE; installing uses that already-generated file.

People installing a ready-made package do **not** need Node.js, npm, Docker, the
source repository, an Apple Developer subscription, or a paid signing certificate.
Internet access to the deployed backend is required.

### Get a ready-made package

Ask the project team for the test build and version to use. The team can share the
DMG/EXE directly, or provide a link to a successful GitHub Actions run:

1. In this repository on GitHub, open **Actions → Client test packages**.
2. Select the successful run for the branch/commit the team wants tested.
3. Under **Artifacts**, download **Company-Brain-macOS-arm64** for an Apple Silicon
   Mac, or **Company-Brain-Windows-x64** for a Windows 11 x64 PC. Sign in with an
   account that has access to the repository.
4. Extract the downloaded artifact ZIP. Inside it, find the `.dmg` or `.exe` to
   install; the other ZIP inside is the alternative portable application package.

Artifacts are available for seven days after a successful workflow run. They only
exist after the packaging workflow has been pushed and run successfully; if none
are available, ask the team for a package or build one using the next section.
There is no separately published release/download page configured.

### Build a package yourself

Only the person **building** needs the [source checkout](#get-a-local-copy),
Node.js **22.13+ (22.x) or 24+**, npm and internet access to download build tools.
On macOS, install Apple's free Command Line Tools if needed
(`xcode-select --install`). No paid signing account/certificate is required.

From the repository root, on **macOS Apple Silicon**, run in Terminal:

```sh
cd client
npm ci
npm run dist:mac
```

From the repository root, on **Windows 11 x64**, run in PowerShell:

```powershell
cd client
npm ci
npm run dist:win
```

If PowerShell blocks `npm.ps1`, use `npm.cmd` instead of `npm` in these commands.
You can also generate the Windows package on your Apple Silicon Mac: after
`npm ci` in `client/`, run `npm run dist:win`. It still needs testing on Windows.

The build creates files in **`client/dist/` on the builder's computer**. These
generated files are ignored by Git, so cloning/pulling the repository does not
download an installer. Share the generated DMG/EXE with testers; each tester does
not have to build it again.

The current source version is **0.1.0**, declared in
[`client/package.json`](client/package.json). For this version, the outputs are:

| Target | Installer in `client/dist/` | ZIP alternative in `client/dist/` |
| --- | --- | --- |
| macOS Apple Silicon | `Company-Brain-0.1.0-mac-arm64.dmg` | `Company-Brain-0.1.0-mac-arm64.zip` |
| Windows 11 x64 | `Company-Brain-0.1.0-windows-x64.exe` | `Company-Brain-0.1.0-windows-x64.zip` |

The builder inserts the version into filenames automatically; you do not supply
it in a command. Run `npm pkg get version` from `client/` to check the version in
your checkout. Below, **`<version>` means the number already present in the file
you received or built**, such as `0.1.0`; there is nothing to rename or guess.
Use the test build supplied by the team, rather than choosing an unrelated CI run.
For validation commands and build details, see [Desktop packaging](docs/desktop-packaging.md).

### macOS — Apple Silicon (M1/M2/M3/M4 and later)

Requires **macOS 13.0 or newer** on arm64; see the
[verification record](docs/desktop-packaging.md#verification-record) for versions actually tested.

1. Open `Company-Brain-<version>-mac-arm64.dmg`.
2. Drag **Company Brain** into **Applications**, eject the disk image, then open
   **Company Brain** from Applications or Finder.
3. This build is ad-hoc signed and not notarized. If macOS blocks the first launch,
   try opening it once, then go to **System Settings → Privacy & Security → Open
   Anyway**, confirm and authenticate if requested. Approve only the team's build.
   This is an exception for that app; do not disable Gatekeeper globally.

The ZIP is an alternative: extract it and move **Company Brain.app** into Applications.
No Rosetta is needed. See [Apple's opening instructions](https://support.apple.com/en-us/102445).

### Windows 11 — x64

1. Run `Company-Brain-<version>-windows-x64.exe`.
2. The installer is unsigned. If SmartScreen displays **Windows protected your
   PC**, choose **More info → Run anyway** if available and you recognize the team's build.
3. Install for your current user, then launch **Company Brain** from the Start
   menu or desktop shortcut. Administrator access is normally unnecessary.

Alternatively, extract the **entire** `Company-Brain-<version>-windows-x64.zip`
to a writable folder and run **Company Brain.exe** there. Keep its supporting
files together. Windows on ARM is outside this package's verification scope.
School-managed policies or Smart App Control may block the build without offering
an exception; use an approved test computer or ask its administrator. See
[Microsoft's signing guidance](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options).

### Connect to the backend

The installed app defaults to **`https://vamk.net:33001`** and includes the public
certificate needed for that backend. No `.env`, terminal command, certificate
installation or server change is needed. For an optional launch-time API override,
see [backend configuration](docs/desktop-packaging.md#backend-configuration).

To remove the app, move it from Applications to Trash on macOS, or use
**Settings → Apps → Installed apps → Company Brain → Uninstall** on Windows.
The app's Chromium cache remains in your user profile; see
[profile locations](docs/desktop-packaging.md#backend-configuration) to remove it too.

## Project structure

```text
company-brain/
├── client/       # Electron application
├── server/       # FastAPI server
├── deploy/       # Server configuration for the three LXC containers
├── docs/         # Project documentation
└── sample-data/  # Fictional demo files
```

The running server setup (three LXC containers, HTTPS entry point, operation and
known limitations) is described in [Deployment and operation](docs/deployment.md).

## Get a local copy

Accept your GitHub collaborator invitation, then run:

```sh
git clone https://github.com/dazakharova/company-brain.git
cd company-brain
```

## Common development commands

Run `make help` (or just `make`) from the repository root to see all shortcuts.
The Makefile detects the OS: Windows recipes use built-in Windows PowerShell;
macOS/Linux recipes use their normal shell. On Windows, install **GNU Make** and
add it to PATH, then run `make` from PowerShell or Command Prompt. Microsoft's
`nmake` uses a different format. No WSL, Bash, or Python helper script is required.
The direct Docker/npm commands below remain available when Make is not installed.

```sh
make env              # First setup; preserves an existing .env
make up               # Build/start the local API and database
make db-migrate       # Apply pending schema migrations
make import-preview   # Check sample files and preview changes
make import           # Save the import
make client-install   # First client setup
make client           # Open the desktop app
```

Other useful targets: `make backend-install`, `make check`, `make backend-test`,
`make client-integration`, `make logs`, `make status`, and `make down`.
`make down` keeps the database volume. `make backend-test` cleans up its own
disposable stack, including after a test failure.

Use [the import guide](docs/data-import.md) for batch options and server settings.
The same import targets support Docker and native Python; machine-specific
defaults can go in the ignored `Makefile.local`.
Database helpers are `make db-status`, `make db-check`, and `make db-history`.
The existing `make db-init` name remains an alias for `make db-migrate`.

## Run the desktop client

Install **Node.js 22 (22.13+) or Node.js 24+**, with npm. If you use nvm, run
`nvm install` and `nvm use` from `client/` to select Node.js 22.

```sh
cd client
npm ci
npm start
```

The Electron window opens the Customers screen with customer records retrieved
from FastAPI and MariaDB, including support email addresses and office/site details.
Choose **Devices** to open the **Laptops** list and search by device ID. It displays
device IDs, manufacturer/model, owning customer names, and readable status labels.
Populate this list with `make db-migrate` and
`make import ONLY="customers laptops"` from the repository root; `make seed`
populates only customers. Both screens preserve searches when switching views
and include loading, empty, and error/retry states.
Start the API/database and initialise customer storage using the instructions below
before launching the client. No AWS credentials are needed. The first install needs
internet access to download npm packages and the Electron binary.

When running from source, the client reads `COMPANY_BRAIN_API_URL` from the repository root `.env` at
startup, defaulting to `http://127.0.0.1:8000` if it is absent. Set that URL to
match the local `API_PORT`, or to your hosted API address. Shell environment
values override `.env` (for example,
`COMPANY_BRAIN_API_URL=http://127.0.0.1:8001 npm start`). See
[client/README.md](client/README.md) for configuration and integration checks.

Run the client in a graphical desktop session on macOS, Windows, or Linux.
See [client/README.md](client/README.md) for development commands, linting,
the client structure, and troubleshooting.

## Start the local API and database

Install Docker Desktop (Windows/macOS) or Docker Engine with the Compose plugin
(Linux), and start Docker. Use Linux containers on Windows. No local Python
installation or AWS account is needed to run the services; the host smoke tests
below require Python 3.11 or newer.

| Component | Version / requirement |
| --- | --- |
| Docker Engine | 24+ (included with current Docker Desktop) |
| Docker Compose | v2.20+; use `docker compose`, not `docker-compose` |
| API runtime | Official `python:3.13-slim` image |
| Database | Official `mariadb:11.4` image (11.4 LTS series) |
| Python packages | Exact direct dependency versions in `server/requirements.txt` |

Image tags track patch updates within their specified series. The first build
needs internet access to download images and Python packages.

Run all commands below from the `company-brain` repository root:

```sh
cp .env.example .env
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
docker compose ps
```

In Windows PowerShell, use `Copy-Item .env.example .env` for the first command.
Copy the file only on first setup so existing settings are preserved. The template
contains working local development values; choose your local passwords before
the first start. `.env` is ignored by Git.

Compose runs FastAPI (`api`) and MariaDB (`db`) as separate services. It initializes
the database and application account, waits for MariaDB to be ready, then starts
the API. Both services should report `healthy`. The API runs as a non-root OS
user and connects to `db:3306` using the application account. The API receives
no database root password. MariaDB grants that account access to `DB_NAME` only.
The database port is available inside the Compose network and is not published
to the host. The API is published on the host's loopback interface.

| Setting in `.env` | Purpose |
| --- | --- |
| `API_PORT` | Host API port; defaults to `8000` |
| `COMPANY_BRAIN_API_URL` | Electron API base URL; keep its local port in sync with `API_PORT` |
| `CLIENT_TEST_API_PORT` | Disposable Electron integration-test API port; defaults to `18007` |
| `COMPANY_BRAIN_IMPORT_DIR` | Host input directory mounted read-only at `/imports`; defaults to `./sample-data` |
| `COMPANY_BRAIN_DOCUMENTS_DIR` | Host PDF root mounted read-only at `/documents`; defaults to `./sample-data` |
| `DB_NAME` | Database created on first initialization |
| `DB_USER` | Application account; must not be `root` |
| `DB_PASSWORD` | Application account password |
| `DB_ROOT_PASSWORD` | Separate MariaDB administration password |

Compose requires all database settings to be nonempty. It sets the API's
`DB_HOST=db` and `DB_PORT=3306` internally. Database names, users, and passwords
initialize an **empty volume only**. Editing `.env` later does not change accounts
in an existing database. Keep the original settings, or update the database
accounts separately before changing them in `.env`.

| Endpoint | Expected response / purpose |
| --- | --- |
| Process health: [http://localhost:8000/health](http://localhost:8000/health) | HTTP 200, `{"status":"ok"}` |
| Database readiness: [http://localhost:8000/health/db](http://localhost:8000/health/db) | HTTP 200, `{"status":"ok","database":"ok"}` after a real `SELECT 1` through the application account |
| Customer listing: [http://localhost:8000/customers](http://localhost:8000/customers) | HTTP 200, JSON array of stored customers; initialise customer storage first as described below |
| Customer search: [http://localhost:8000/customers?query=West%20Quay](http://localhost:8000/customers?query=West%20Quay) | Optional `query` matches organisation names or customer IDs; no matches return `[]` |
| Customer details: [http://localhost:8000/customers/CUST-002](http://localhost:8000/customers/CUST-002) | HTTP 200, four customer fields plus only its associated `laptops`; no laptops return `laptops: []`; exact case-sensitive lookup; unknown IDs return 404 |
| Laptop listing/search: [http://localhost:8000/laptops](http://localhost:8000/laptops) | HTTP 200, stored laptop array; optional `query` matches a literal device ID substring, ignoring case; no matches return `[]` |
| Laptop details: [http://localhost:8000/laptops/LT-1042](http://localhost:8000/laptops/LT-1042) | HTTP 200, eight laptop fields including `customer_id`; exact case-sensitive lookup; unknown IDs return 404 |
| Customer agreements: [http://localhost:8000/customers/CUST-002/agreements](http://localhost:8000/customers/CUST-002/agreements) | HTTP 200, all agreement periods with inclusive `is_current` validity |
| Agreement PDF: [http://localhost:8000/agreements/AGR-002-2026A/pdf](http://localhost:8000/agreements/AGR-002-2026A/pdf) | Open the stored PDF inline by exact agreement ID, including expired agreements |
| Swagger UI: [http://localhost:8000/docs](http://localhost:8000/docs) | Interactive API documentation |
| OpenAPI schema: [http://localhost:8000/openapi.json](http://localhost:8000/openapi.json) | Machine-readable API definition |

Database readiness returns HTTP 503 with `{"detail":"Database unavailable"}`
if connecting, authenticating, or querying fails. Connections and reads have
short timeouts; each request opens and closes a fresh connection. The synchronous
database check runs in FastAPI's thread pool. Compose uses this endpoint for API
health, while `/health` continues to report whether the API process is responding.
Swagger UI uses CDN-hosted JavaScript and CSS and needs browser internet access.

## Apply database migrations and development data

With the services running, apply the versioned schema migrations and optionally load the
three fictional development customers:

```sh
docker compose exec api python -m app.migrate upgrade
docker compose exec api python -m app.migrate check
docker compose exec api python -m app.seed
```

These commands can be repeated against an existing volume. Seeding inserts only
missing customer IDs and preserves existing records and local edits. It also
applies pending migrations if needed. Seeding runs only when explicitly requested.
Migrations create all five MVP tables and preserve matching existing tables/data.
The old `app.init_db` command remains a compatibility alias. See
[Database migrations](docs/database-migrations.md) for existing-database adoption,
revision history, tests, and deployment on the API server.
See [Customer storage](docs/customer-storage.md) for the agreed fields, Python
storage interface, and isolated MariaDB integration tests.
See [Customer API](docs/customer-api.md) for listing/search and customer details
with associated laptops, request examples, and API tests against the isolated
MariaDB database.
See [Laptop API](docs/laptop-api.md) for laptop listing, device ID search, exact
detail retrieval with customer references, and automated tests. Populate laptops
using the importer below; customer seeding does not insert laptops.
See [Support-ticket API](docs/ticket-api.md) for individual ticket retrieval,
customer and laptop ticket histories, UTC timestamps, and error responses.
See [Agreement API](docs/agreement-api.md) for customer agreement retrieval,
inclusive validity, PDF access, document-root configuration, and automated tests.

## Import CSV, JSON, agreements and guides

Run the admin importer explicitly after schema setup. Preview the changes first,
then run without `--dry-run` to save them:

```sh
docker compose exec api python -m app.import_data /imports --dry-run
docker compose exec api python -m app.import_data /imports
```

Compose makes the supplied sample files available at `/imports` and the PDF root
at `/documents`, both read-only. The importer validates all selected inputs,
inserts new records, updates changed records and skips identical records in one
transaction. Existing records missing from a batch are retained and reported.
Client uploads are outside the scope of this feature.

See [Data import](docs/data-import.md) for supported formats, partial imports,
new local export directories, PDF storage, test commands, and step-by-step
instructions for moving this workflow to the Proxmox API container after #24.

## Verify the environment

With the services running, use Python 3.11+ on the **host computer**. These smoke
tests make real HTTP requests and need no third-party Python packages:

```sh
python3 -m unittest discover -s server/tests -v
```

On Windows, use `py -3` instead of `python3`. All four tests should pass, checking
host access to the API, a successful MariaDB query, Swagger UI, and OpenAPI.
Any failed request or incorrect response makes the command exit nonzero.

To verify failure reporting, stop only MariaDB and rerun the same smoke check:

```sh
docker compose stop db
python3 -m unittest discover -s server/tests -v
```

The database connectivity test must **fail with HTTP 503**, giving the command
a nonzero exit status; the other three tests should still pass. For a direct
inspection, open http://localhost:8000/health/db or run
`curl -i http://localhost:8000/health/db`. Restore MariaDB and verify recovery:

```sh
docker compose up --wait --wait-timeout 180 db
python3 -m unittest discover -s server/tests -v
```

All four tests should pass again without restarting the API manually. The API's
Docker health status returns to `healthy` on its next scheduled check. Targeting
`db` here avoids Compose rejecting the API's previous `unhealthy` status before
that next check runs.

## Daily development and persistent data

```sh
docker compose logs -f api db
```

Stop following logs with Ctrl+C. Use `docker compose stop` to stop the services,
then `docker compose up --wait --wait-timeout 180` to resume them. After changing
backend code or dependencies, rebuild with:

```sh
docker compose up --build --wait --wait-timeout 180
```

MariaDB stores its data in the named volume `mariadb-data` (normally named
`company-brain_mariadb-data` in Docker). Data survives service restarts, image
rebuilds, and `docker compose down` followed by `docker compose up`.
`docker compose down` removes the containers and network while keeping the data.
**`docker compose down --volumes` permanently deletes the local database.**
Use that command only when deliberately resetting disposable local data, then
start the environment again to initialize it with the current `.env` settings.

## Troubleshooting

- **Docker connection error:** start Docker Desktop or the Docker Engine service.
- **Missing settings:** copy `.env.example` to `.env` and fill in all database
  settings. Run `docker compose config --quiet` to validate without printing passwords.
- **Port 8000 in use:** stop an old standalone backend container if present, or
  set `API_PORT=8001` and `COMPANY_BRAIN_API_URL=http://127.0.0.1:8001` in `.env`,
  rerun `docker compose up --wait`, and restart Electron. Use port 8001 in URLs
  and set `BACKEND_URL=http://localhost:8001` for the Python smoke tests. On macOS/Linux:
  `BACKEND_URL=http://localhost:8001 python3 -m unittest discover -s server/tests -v`.
  In PowerShell, first run `$env:BACKEND_URL = "http://localhost:8001"`.
- **Database readiness fails or startup times out:** inspect
  `docker compose logs --tail=100 api db`. Check that the application credentials
  match the ones used when the volume was first initialized. Fix the settings
  and run `docker compose up --build --wait --wait-timeout 180` again.
