# Database migrations

Alembic tracks the applied schema version in `alembic_version`. Migration files
in `server/migrations/versions/` replace `app/schema.sql`:

- `0001_customers`: customer table.
- `0002_mvp_tables`: laptops, agreements, tickets and guide revisions, with keys,
  indexes and constraints.

Migrations change database structure; they do not import records or documents.
They run explicitly, not at API startup.

## Local commands

From the repository root, with Docker running and your existing `.env` configured:

```sh
docker compose up --build --wait --wait-timeout 180
docker compose exec api python -m app.migrate current
docker compose exec api python -m app.migrate upgrade
docker compose exec api python -m app.migrate check
```

`current` shows the applied version; `upgrade` applies pending revisions;
`check` fails if revisions remain pending. `history` lists available revisions.
The existing `app.init_db` command delegates to `upgrade` for compatibility.
Make shortcuts: `make db-migrate`, `make db-status`, `make db-check` and
`make db-history`. `make db-init` remains an alias for `make db-migrate`.

## Existing data and failures

The initial revisions validate and adopt matching existing tables without clearing
records. Incompatible tables stop the upgrade; do not reset the volume or blindly
stamp the database version.

MariaDB DDL is not transactional: a failed upgrade can leave some tables created.
Inspect the error before retrying; these initial revisions can resume using matching
tables. Revisions are forward-only. Reverse changes through a corrective migration
or a database backup.

## Server deployment

Back up the database, deploy the reviewed code through Git, and install the updated
`server/requirements.txt`. On the API LXC, use the API service user and Python
environment. From `server/`, run the same actions directly:

```sh
python -m app.migrate upgrade
python -m app.migrate check
```

Supply the API's `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`.
The command does not load `.env` or inherit a running service's environment.
For Docker deployment, keep the local command form above.

Existing application grants suffice for the initial revisions. Future ALTER/index
changes need separately reviewed privileges. Apply migrations before importing data.

## Add a schema change

With backend dependencies installed, run from the repository root:

```sh
python -m alembic -c server/alembic.ini revision -m "describe the change"
```

Alembic uses `script.py.mako` as the template for the new Python migration file.
Implement its `upgrade()`, review permissions/data compatibility, and add an upgrade
test. Autogeneration is not configured. Add new revisions instead of editing applied ones.

## Tests

```sh
docker compose -f compose.storage-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.storage-test.yaml down
```

Tests use a disposable `_test` database and cover upgrades, existing data,
constraints, partial failures and limited permissions. Never run them against a
live database.
