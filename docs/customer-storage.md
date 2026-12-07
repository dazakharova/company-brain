# Customer storage and development data

Customers are persisted in the existing MariaDB database using the application
account from Compose. The backend's `app.customers` module provides storage;
the [customer API](customer-api.md) lists, searches, and retrieves these stored
records with their associated laptops.
The Electron Customers screen retrieves these records through the API. See the
[client guide](../client/README.md) for configuration and end-to-end verification.
File imports use the [admin import command](data-import.md), which can update
existing records. Development seeding retains its insert-missing behaviour.

## Structure

Migration `0001_customers` defines the `customers` InnoDB table. Its four required
fields match the agreed sample data and client customer model:

| Field | SQL type | Meaning |
| --- | --- | --- |
| `customer_id` | `VARCHAR(64)` primary key | Stable, case-sensitive customer ID, e.g. `CUST-001` |
| `organisation_name` | `VARCHAR(255)` | Customer organisation name |
| `support_email` | `VARCHAR(254)` | Support contact address |
| `site` | `VARCHAR(255)` | Office or site description |

All columns are `NOT NULL`, and the table uses `utf8mb4` for Unicode text.
The Python `Customer` model requires nonempty strings within these limits and
rejects unknown fields. The customer ID is the unique identity; organisations
may share names, email addresses, or sites.

## Initialise and seed

Follow the repository README to create `.env` and start the services. Then run
these commands from the repository root:

```sh
docker compose exec api python -m app.migrate upgrade
docker compose exec api python -m app.seed
```

Rebuild first with `docker compose up --build --wait --wait-timeout 180` after
pulling backend changes. These commands also work with an existing database
volume; no volume reset is required.

Schema setup runs [versioned migrations](database-migrations.md) and can be repeated.
The initial revisions create missing MVP tables or adopt matching existing ones
without clearing records. Incompatible legacy definitions are rejected; future
schema changes belong in new revisions. `app.init_db` remains a compatibility alias.

Seeding also initialises the schema if it is missing. The three explicit Python
fixtures in `server/app/seed.py` match the fictional sample customers:

| ID | Organisation | Support email | Site |
| --- | --- | --- | --- |
| `CUST-001` | Birchline Design Studio | it@birchline.example | Studio Office |
| `CUST-002` | West Quay Accounting | it@westquay.example | Central Office |
| `CUST-003` | Harbour Room Events | it@harbourroom.example | Event Office |

The first run on an empty database prints `Inserted 3 development customer(s)`;
subsequent runs print `Inserted 0 development customer(s)`. The command inserts
only missing IDs using the database primary key to handle conflicts, including
concurrent seed runs. It preserves every field of existing records, including
local edits to seeded customers, and keeps all unrelated customers. All fixture
inserts run in one transaction; a failure rolls back that batch. If a fixture
changes later, an existing row still keeps its stored values.

Seeding is an explicit development action and does not run at API startup.
No files are parsed or imported. Failures exit nonzero; check database health
and the command's error output before retrying. Database contents persist in the
normal Compose volume as described in the repository README.

## Use the storage module

The Python interface is available inside the API container or from `server/`
with `server/requirements.txt` installed and `DB_HOST`, `DB_PORT`, `DB_NAME`,
`DB_USER`, and `DB_PASSWORD` set. The repository `.env` is passed by Compose;
these modules do not load `.env` automatically. The Compose database is internal,
so using the API container is the simplest local workflow.

```python
from app.customers import Customer, create_customer, get_customer, list_customers

create_customer(
    Customer(
        customer_id="CUST-004",
        organisation_name="Example Organisation",
        support_email="support@example.test",
        site="Main Office",
    )
)
customer = get_customer("CUST-004")
customers = list_customers()
matches = list_customers(query="west quay")
```

`create_customer` commits before returning and raises `CustomerAlreadyExists`
for a duplicate ID without changing the stored record. `get_customer` returns
`None` when absent; `list_customers` returns a list ordered by ID, or an empty
list. Its optional `query` argument searches literal substrings of organisation
names or IDs without case sensitivity, after trimming surrounding whitespace.
Blank queries return all records. This search does not change the exact,
case-sensitive ID behaviour of `get_customer`. Each call opens and closes its
own connection. SQL values are bound as parameters, and search wildcards are
escaped. Other database failures propagate to the caller; the HTTP API maps
connection and query failures to HTTP 503.

For a quick inspection after seeding:

```sh
docker compose exec api python -c "from app.customers import list_customers; print([c.model_dump() for c in list_customers()])"
```

## Verify storage against MariaDB

The integration tests use their own Compose project, application account, and
temporary MariaDB storage. They publish no ports and do not use `.env` database
credentials or the normal development volume:

```sh
docker compose -f compose.storage-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.storage-test.yaml down
```

The first command returns the test container's exit code. Storage tests cover persistent
round trips, Unicode and parameterised queries, duplicate IDs, repeatable schema
and CLI commands, seed preservation, concurrent seeds, and transaction rollback.
The same command runs [customer HTTP API tests](customer-api.md#automated-tests)
for listing, search, detail retrieval and laptop ownership, empty results, failure
handling, and the OpenAPI contract.
Tests recreate the test MVP tables and migration history between cases and refuse database names
that do not end in `_test`. Run them through this isolated configuration.

The existing host smoke tests remain separate:

```sh
python3 -m unittest discover -s server/tests -v
```

Those check the running development API and database health without modifying
customer records.
