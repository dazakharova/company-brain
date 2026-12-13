# Development setup

For a ready-made desktop app, use the [installation guide](../README.md).
This guide runs Electron from source with a local FastAPI/MariaDB environment.

## Prerequisites

| Tool | Requirement |
| --- | --- |
| Git | Repository access; accept your collaborator invitation if required |
| Node.js and npm | Node 22.13+ (22.x) or 24+; `client/.nvmrc` selects Node 22 |
| Docker | Engine 24+ and Compose v2.20+; Docker Desktop on macOS/Windows is suitable |
| GNU Make | Recommended for the shortcuts below; on Windows, install it and add it to PATH |
| Python | 3.11+ for host-side backend checks; services run Python inside Docker |

Start Docker before setup; use Linux containers on Windows. Electron needs a
graphical desktop session. The first install downloads dependencies and images.
No AWS account is required.

## First setup

```sh
git clone https://github.com/dazakharova/company-brain.git
cd company-brain
make env
```

Edit the new `.env` and choose distinct local database passwords before the first
start. `make env` preserves an existing file. Then, from the repository root:

```sh
make config
make up
make db-migrate
make import-preview
```

Review the preview, then import the fictional data and launch the app:

```sh
make import
make client-install
make client
```

The API and database should report `healthy` in `make status`. The import loads
3 customers, 12 laptops, 4 agreements, 9 tickets, and 8 guide revisions. The
separate `make seed` command inserts only missing demo customers.

### Setup without Make

Run these commands from the repository root. Copy `.env.example` to `.env` only
on first setup and configure the passwords before starting:

```sh
cp .env.example .env
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
docker compose exec api python -m app.migrate upgrade
docker compose exec api python -m app.import_data /imports --dry-run
```

After reviewing the preview:

```sh
docker compose exec api python -m app.import_data /imports
cd client
npm ci
npm start
```

In PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Use `npm.cmd`
if PowerShell blocks `npm.ps1`. Make's Windows recipes use built-in PowerShell;
Microsoft's `nmake` is incompatible with this Makefile.

## Local configuration

The ignored root `.env` configures Compose and source launches of Electron.
Shell environment values override the client's `.env` settings. Restart Electron
when changing its settings; use `make up` to apply Compose changes.

| Setting | Purpose / default |
| --- | --- |
| `API_PORT` | Host API port, `8000` |
| `COMPANY_BRAIN_API_URL` | Source client's API URL, `http://127.0.0.1:8000`; keep its port in sync with `API_PORT` |
| `CLIENT_TEST_API_PORT` | Disposable Electron integration-test port, `18007` |
| `COMPANY_BRAIN_IMPORT_DIR` | Host batch directory mounted read-only at `/imports`, `./sample-data` |
| `COMPANY_BRAIN_DOCUMENTS_DIR` | Host PDF root mounted read-only at `/documents`, `./sample-data` |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Nonempty local database/application account settings; user must not be `root` |
| `DB_ROOT_PASSWORD` | Separate MariaDB administration password |

Database settings initialize an **empty volume only**. Editing `.env` does not
change accounts in an existing database; update accounts separately before
changing those settings. Compose supplies `DB_HOST=db`, `DB_PORT=3306`, and
`COMPANY_BRAIN_DOCUMENT_ROOT=/documents` inside the API container.

The API uses a non-root OS user and the database application account. MariaDB is
accessible only within the Compose network; the API binds to the host's loopback
interface. Local images use `python:3.13-slim` and `mariadb:11.4`; patch releases
can change within those tags. Direct Python dependencies are pinned in
`server/requirements.txt`.

### Use a hosted API from source

Set `COMPANY_BRAIN_API_URL=https://vamk.net:33001` in `.env`, or override it for one
launch. From `client/`, on macOS/Linux:

```sh
COMPANY_BRAIN_API_URL=https://vamk.net:33001 npm start
```

On Windows PowerShell:

```powershell
$env:COMPANY_BRAIN_API_URL = "https://vamk.net:33001"
npm start
Remove-Item Env:COMPANY_BRAIN_API_URL
```

The client accepts HTTP(S) base URLs, including proxy path prefixes, without
credentials, query strings, or fragments. It reads only `COMPANY_BRAIN_API_URL`
and `CLIENT_TEST_API_PORT` from `.env`, independently of the shell's working
directory. A missing API setting falls back to `http://127.0.0.1:8000`.
The deployed backend's public certificate is trusted only for its exact origin;
other HTTPS servers need normally trusted certificates.

Installed apps have different defaults and do not read `.env`; see
[packaged configuration](desktop-packaging.md#backend-configuration).

## Daily commands

Run from the repository root; `make help` lists all targets.

| Command | Purpose |
| --- | --- |
| `make up` | Build/start services; rerun after backend code or dependency changes |
| `make status` / `make logs` | Inspect services / follow API and database logs |
| `make stop` / `make down` | Stop services / remove containers and network; both keep database data |
| `make client` / `make client-dev` | Launch Electron / launch with Developer Tools |
| `make backend-install` | Create `.venv` and install backend/development dependencies |
| `make check` | Check Python lint/formatting and client lint/unit tests |

Reload renderer changes with **Cmd+R / Ctrl+R**. Restart Electron after changes
to the main process or preload. Commit `package.json` and `package-lock.json`
when changing client dependencies.

Database data lives in the `mariadb-data` volume and survives restarts, rebuilds,
and `docker compose down`. **`docker compose down --volumes` permanently deletes
the local database.** Use it only to deliberately reset disposable data.

See [testing](testing.md), [migrations](database-migrations.md), and
[data import](data-import.md) for specialist commands. Machine-specific Make
defaults can go in the ignored `Makefile.local`.

## Health checks and troubleshooting

At the default port, `/health` checks the API process and `/health/db` checks a
real database query; both should return HTTP 200. Database failures return HTTP
503 from `/health/db`. [Swagger UI](http://localhost:8000/docs) provides the API
reference and needs internet access for its CDN assets.

| Problem | Action |
| --- | --- |
| Docker connection error | Start Docker Desktop or the Docker Engine service |
| Missing settings | Run `make env`, fill in database settings, then `make config` to validate without printing passwords |
| Port 8000 in use | Set `API_PORT=8001` and `COMPANY_BRAIN_API_URL=http://127.0.0.1:8001`; run `make up` and restart Electron |
| Database unhealthy or startup timeout | Check `docker compose logs --tail=100 api db`; compare credentials with the ones used to initialize the volume |
| Empty app lists | Apply migrations and import the sample data; `make seed` loads only customers |
| Blank Electron window | Use `make client-dev` and inspect the console |
| Missing Electron binary | Restore network access and rerun `make client-install` |

For smoke checks on a different port, set `BACKEND_URL` as described in
[testing](testing.md#running-api-smoke-checks).

## Project layout

| Folder | Purpose |
| --- | --- |
| `client/` | Electron app and client tests |
| `server/` | FastAPI app, migrations, and backend tests |
| `deploy/` | Configuration and setup for the three server containers |
| `docs/` | Development, reference, and operation guides |
| `sample-data/` | Fictional import files and demo scenarios |
