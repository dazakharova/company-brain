# Customer listing and search API

## Request

`GET /customers` retrieves customer records from MariaDB. The optional `query`
parameter searches organisation names and customer IDs:

| Request | Behaviour |
| --- | --- |
| `GET /customers` | List all customers |
| `GET /customers?query=West%20Quay` | Match a full or partial organisation name |
| `GET /customers?query=cust-003` | Match a full or partial customer ID |
| `GET /customers?query=cust-00` | Return all customers whose ID or organisation name contains `cust-00` |

Search ignores case and trims surrounding whitespace. An omitted, empty, or
whitespace-only query lists all customers. A record matches when **either** its
organisation name or its customer ID contains the search text; a record matching
both fields appears once. Email addresses and sites are not searched.

Search text is literal: `%`, `_`, `!`, backslashes, and quotes have no special
search meaning. Values are passed to MariaDB as bound SQL parameters, with SQL
`LIKE` wildcards escaped. Results are always ordered by ascending `customer_id`.
This endpoint returns all matches without pagination.

## Responses

HTTP **200** returns a JSON array. Every customer has exactly these four required
string fields, matching the storage and desktop client models:

```json
[
  {
    "customer_id": "CUST-002",
    "organisation_name": "West Quay Accounting",
    "support_email": "it@westquay.example",
    "site": "Central Office"
  }
]
```

An empty database or a search with no matches returns HTTP **200** with `[]`.

Database connection or query failures return HTTP **503** with:

```json
{"detail": "Database unavailable"}
```

Database errors are not reported as empty search results. Connection details,
credentials, and SQL error messages are excluded from the response.

The endpoint only reads stored records. Initialise the schema before requesting
customers; a missing table is a database query failure. Development seeding is
optional and explicit. See [Customer storage](customer-storage.md) for setup.
The Electron Customers view consumes this endpoint through its isolated desktop
bridge. See [the client guide](../client/README.md) for API address configuration
and the real Electron/API/MariaDB workflow checks.

## Try it locally

From the repository root, with the services running:

```sh
docker compose exec api python -m app.init_db
docker compose exec api python -m app.seed
curl http://localhost:8000/customers
curl --get --data-urlencode 'query=West Quay' http://localhost:8000/customers
curl --get --data-urlencode 'query=cust-003' http://localhost:8000/customers
curl --get --data-urlencode 'query=no matching organisation' http://localhost:8000/customers
```

Use the configured `API_PORT` if it differs from 8000. The live
[Swagger UI](http://localhost:8000/docs) and
[OpenAPI schema](http://localhost:8000/openapi.json) describe the query parameter,
customer response fields, and database failure response.

## Automated tests

Run from the repository root with Docker available:

```sh
docker compose -f compose.storage-test.yaml up --build --abort-on-container-exit --exit-code-from test
docker compose -f compose.storage-test.yaml down
```

This runs the existing storage tests and customer API tests against an isolated,
temporary MariaDB database. It does not use the development database or its
credentials. The API tests start the actual FastAPI application with Uvicorn on
an ephemeral loopback port and make real HTTP requests using Python's standard
library. No extra test dependencies are required.

Coverage includes persisted fields and ordering, empty databases, full and
partial organisation/ID searches, case and surrounding whitespace, blank and
no-match searches, Unicode, literal wildcard characters, SQL injection input,
database failures and recovery, and the generated OpenAPI contract.
