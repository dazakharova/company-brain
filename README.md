# Company Brain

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

The client reads `COMPANY_BRAIN_API_URL` from the repository root `.env` at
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
