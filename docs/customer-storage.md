# Customer storage and development data

Customers are persisted in the existing MariaDB database using the application
account from Compose. The backend's `app.customers` module provides storage;
the [customer API](customer-api.md) lists, searches, and retrieves these stored
records with their associated laptops.
File imports use the [admin import command](data-import.md), which can update
existing records. Development seeding retains its insert-missing behaviour.

## Model

Migration `0001_customers` defines the customer table. The Python `Customer` model
requires nonempty strings, rejects unknown fields, and follows the field limits
in the [database schema](mvp-database-schema.md#customers). Customer IDs are unique
and case-sensitive; names, email addresses, and sites may be shared.

## Initialise and seed

Follow [development setup](development.md) to create `.env` and start services. Then run
these commands from the repository root:

```sh
make db-migrate
make seed
```

Migrations create or adopt matching tables without clearing records; see
[migrations](database-migrations.md) for legacy adoption and failures.

Seeding inserts only missing IDs for the three fictional customers in
`server/app/seed.py`. It preserves existing fields and unrelated records, including
under concurrent runs. Inserts are transactional; a failure rolls back the batch.
The first empty-database run inserts 3 customers; repeated runs insert 0. Seeding
also applies migrations and runs only when requested, not at API startup.
Use [data import](data-import.md) to update existing records or load other datasets.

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

## Tests

Run `make backend-test` for the isolated MariaDB suite. Storage cases are in
[`test_customers.py`](../server/tests/storage/test_customers.py); seeding and
migration cases run in the same disposable environment. See [testing](testing.md)
for setup, cleanup, and read-only smoke checks.
