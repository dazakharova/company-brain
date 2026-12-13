# Testing

Run Make commands from the repository root. For first setup, see
[development](development.md). Backend lint tools need `make backend-install`;
client checks need `make client-install`.

## Choose a check

| Command | Scope | Requirements / data used |
| --- | --- | --- |
| `make check` | Python lint/formatting, client lint and unit/HTTP tests | Python and Node; no running API or database |
| `make backend-test` | Storage, migrations, imports, and API contracts | Docker; disposable MariaDB database |
| `make client-integration` | Electron customer, laptop, ticket, and guide workflows, including outage/retry | Docker and a desktop session; disposable API/database |
| `make client-ui` | Electron workflows against your configured API | Desktop session and the full imported sample data; no outage/database mutations |
| `make smoke` | Health, database readiness, Swagger UI, and OpenAPI | Python 3.11+; running development API |

The backend and client integration commands remove their containers and network
on exit. After an interrupted backend run, use `make backend-test-clean`.
Storage tests recreate tables and refuse database names without a `_test` suffix;
run them only through the disposable configuration.

For client screenshots, run from `client/`:

```sh
npm run test:integration -- --screenshots
```

Screenshots go to the ignored `client/test-results/` directory. The disposable
client stack uses `compose.client-test.yaml`, tmpfs MariaDB storage, and port
`18007`; change `CLIENT_TEST_API_PORT` in `.env` or the shell if needed. It imports
the full sample pack and checks stored records, navigation, loading/empty/error
states, retry, safe rendering, and desktop/compact layouts.

`make client-ui` uses `COMPANY_BRAIN_API_URL` and expects 3 sample customers,
12 laptops, the sample agreements/tickets/PDFs, and 6 published guides.
Use the disposable integration command for outage and empty-database checks.

## Direct commands

Without Make, run the backend suite from the repository root:

```sh
docker compose -f compose.storage-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.storage-test.yaml down
```

Always run the cleanup command, including after a failure. The first command
returns the test container's exit code.

From `client/`:

| Command | Purpose |
| --- | --- |
| `npm run lint` / `npm test` | ESLint / unit and local HTTP transport tests |
| `npm run test:integration` | Complete disposable Electron/API/database workflow |
| `npm run test:ui` | UI checks against the configured, sample-populated API |
| `npm run test:tickets` | Ticket details/navigation with local HTTP fixtures; desktop required, no database |
| `npm run test:backend` | Read-only checks of the deployed API and bundled certificate trust in Electron |
| `npm run test:package` | Inspect and launch a built app with disposable local fixtures |

For package checks, deployed-backend checks, and manual PDF viewer verification,
see [desktop packaging](desktop-packaging.md#package-checks).

## Running API smoke checks

With local services running, from the repository root:

```sh
python3 -m unittest discover -s server/tests -v
```

On Windows, use `py -3` instead of `python3`. These four read-only checks use
Python's standard library. If your API port differs from 8000, set `BACKEND_URL`:

```sh
BACKEND_URL=http://localhost:8001 python3 -m unittest discover -s server/tests -v
```

In PowerShell, first set `$env:BACKEND_URL = "http://localhost:8001"`.

To check database failure reporting deliberately, stop the **local** database:

```sh
docker compose stop db
python3 -m unittest discover -s server/tests -v
```

The database test should fail with HTTP 503; the other three should pass.
Restore the database and rerun the tests:

```sh
docker compose up --wait --wait-timeout 180 db
python3 -m unittest discover -s server/tests -v
```

All four should pass without an API restart. Compose marks the API healthy on
its next health check; starting only `db` avoids the API's previous unhealthy state.

## Continuous integration

| Workflow | Checks / triggers |
| --- | --- |
| [Backend checks](../.github/workflows/backend-checks.yml) | Python lint/formatting, isolated MariaDB/API tests, smoke checks, Docker build; changes to `server/`, `sample-data/`, or the workflow |
| [Client checks](../.github/workflows/client-checks.yml) | Lint, unit tests, and disposable full-stack Electron UI checks under Xvfb; changes to `client/`, `compose.client-test.yaml`, or the workflow |
| [Client test packages](../.github/workflows/client-packages.yml) | macOS/Windows builds and packaged fixture checks; changes to `client/`, the public certificate, or the workflow; also supports manual dispatch |

Workflows run on matching pull requests targeting `main` and pushes to `main`.
Read results in **Checks** or **Actions**. Dated manual and deployment evidence
is kept in [verification records](verification-records.md).
