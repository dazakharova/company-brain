# Customer listing, search, and details API

See [API conventions](api.md#shared-conventions) for ID validation, database errors,
and setup requirements.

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

## Customer details

`GET /customers/{customer_id}` retrieves one stored customer and its associated
laptops. The path ID is exact and case-sensitive; whitespace is not trimmed.
For example, `/customers/CUST-002` does not match `cust-002` or a partial ID.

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

A failed laptop lookup never returns a partial customer or an empty laptop array.

## Try it locally

From the repository root, with the services running:

```sh
make db-migrate
make seed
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

## Tests

Run `make backend-test`; see [testing](testing.md) for prerequisites and isolation.
Endpoint cases are in [`test_customer_api.py`](../server/tests/storage/test_customer_api.py).
