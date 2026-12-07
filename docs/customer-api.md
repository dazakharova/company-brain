# Customer listing, search, and details API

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

## Customer details

`GET /customers/{customer_id}` retrieves one stored customer and its associated
laptops. The path ID is exact and case-sensitive; whitespace is not trimmed.
For example, `/customers/CUST-002` does not match `cust-002` or a partial ID.
IDs must contain 1–64 characters; IDs exceeding 64 characters return HTTP **422**
with FastAPI's validation error identifying `path.customer_id`.

HTTP **200** returns the same four customer fields as the listing, plus a required
`laptops` array. Every laptop includes the eight fields documented in the
[Laptop API](laptop-api.md), including its owning `customer_id`. The following
example illustrates the shape with one laptop:

```json
{
  "customer_id": "CUST-002",
  "organisation_name": "West Quay Accounting",
  "support_email": "it@westquay.example",
  "site": "Central Office",
  "laptops": [
    {
      "device_id": "LT-1042",
      "customer_id": "CUST-002",
      "manufacturer": "Dell",
      "model": "Latitude 5450",
      "serial_number": "EI-SAMPLE-1042",
      "operating_system": "Windows 11 Pro",
      "site": "Central Office",
      "status": "in_repair"
    }
  ]
}
```

Laptops are selected by exact customer ID, ordered by ascending `device_id`,
and include all statuses (`active`, `in_repair`, `retired`) without pagination.
Shared organisation names, contact details, or sites do not establish ownership.
Laptop sites are returned as stored and may differ from the customer's site.
The existing listing/search endpoint continues to return only the four customer
fields.

| Condition | Response |
| --- | --- |
| Existing customer with laptops | **200**, customer fields and only its associated laptops |
| Existing customer without laptops | **200**, customer fields and `"laptops": []` |
| Unknown customer ID | **404**, `{"detail": "Customer not found"}` |
| ID longer than 64 characters | **422**, path validation error |
| Customer or laptop database lookup fails | **503**, `{"detail": "Database unavailable"}` |

A failed laptop lookup never returns a partial customer or an empty laptop
array. Both endpoints only read persisted data and do not create tables, import
files, or seed customers. Apply migrations before requesting details; missing
tables produce 503. Requests for an unknown customer return 404 without querying
laptops. Responses exclude credentials, connection details, SQL, and driver errors.

## Try it locally

From the repository root, with the services running:

```sh
docker compose exec api python -m app.init_db
docker compose exec api python -m app.seed
curl http://localhost:8000/customers
curl --get --data-urlencode 'query=West Quay' http://localhost:8000/customers
curl --get --data-urlencode 'query=cust-003' http://localhost:8000/customers
curl --get --data-urlencode 'query=no matching organisation' http://localhost:8000/customers
curl http://localhost:8000/customers/CUST-002
curl -i http://localhost:8000/customers/CUST-999
```

On an empty database, seeding creates customers without laptops, so the detail
request above returns `"laptops": []`. To populate the supplied fictional data:

```sh
make import-preview ONLY="customers laptops"
make import ONLY="customers laptops"
curl http://localhost:8000/customers/CUST-002
```

The full sample pack has 12 laptops across three customers; `LT-1042` belongs
to `CUST-002`. See [Data import](data-import.md) for native and server commands.
Use the configured `API_PORT` if it differs from 8000. The live
[Swagger UI](http://localhost:8000/docs) and
[OpenAPI schema](http://localhost:8000/openapi.json) describe both endpoints,
parameters, customer and nested laptop fields, and error responses under the
`Customers` tag.

## Automated tests

Run from the repository root with Docker available:

```sh
make backend-check
make backend-test
```

This runs the existing storage tests and customer API tests against an isolated,
temporary MariaDB database. It does not use the development database or its
credentials. The API tests start the actual FastAPI application with Uvicorn on
an ephemeral loopback port and make real HTTP requests using Python's standard
library. No extra test dependencies are required.

Coverage includes persisted fields and ordering, empty databases, full and
partial organisation/ID searches, case and surrounding whitespace, blank and
no-match searches, Unicode, literal wildcard characters, SQL injection input,
database failures and recovery, and the generated OpenAPI contract. Detail tests
also verify all persisted fields, exact customer retrieval, laptop ownership and
ordering across all statuses, customers without laptops, unknown IDs, case-distinct
IDs, ID length validation, imported sample associations, stored updates, and
failure handling for both customer and laptop lookups. The existing Compose test
runner and backend CI automatically discover these tests.
