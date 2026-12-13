# Laptop listing, search, and details API

See [API conventions](api.md#shared-conventions) for ID validation, database errors,
and setup requirements.

## Requests

These read-only endpoints retrieve laptop records from MariaDB:

| Request | Behaviour |
| --- | --- |
| `GET /laptops` | List all stored laptops |
| `GET /laptops?query=LT-1042` | Search for a full or partial device ID |
| `GET /laptops?query=lt-104` | Return all laptops whose device ID contains `lt-104`, ignoring case |
| `GET /laptops/LT-1042` | Retrieve one laptop by its exact, case-sensitive device ID |

Listing and search return a JSON array ordered by ascending `device_id` using the
database's case-sensitive ID collation. All statuses are included. There is no
pagination. Search trims surrounding whitespace and ignores case; an omitted,
empty, or whitespace-only `query` lists all laptops. Only `device_id` is searched;
customer IDs, manufacturers, models, serial numbers, operating systems, sites,
and statuses do not match search text.

Search text is literal. `%`, `_`, `!`, backslashes, and quotes have no special
search meaning. SQL values are bound parameters and `LIKE` wildcards are escaped.

Detail lookups require the complete ID with its stored case. Whitespace is not
trimmed. For example, searching `lt-1042` can find `LT-1042`, while requesting
`GET /laptops/lt-1042` returns 404 unless that exact lowercase ID is stored.

## Successful responses

HTTP **200** from `GET /laptops/LT-1042` returns one object:

```json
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
```

Listing and search return an array of objects with these same eight required
string fields. `status` is `active`, `in_repair`, or `retired`. The fields and
length limits match the [agreed database schema](mvp-database-schema.md#laptops)
and the admin import model.

`customer_id` references `customers.customer_id`; the database foreign key
ensures that every stored laptop has an existing owner. Customer information is
available through the [customer listing/search API](customer-api.md). The laptop
response's `site` is the device location, which may differ from its owner's site.

An empty database or a search with no matches returns HTTP **200** with `[]`.
An unknown exact device ID returns HTTP **404** with:

```json
{"detail": "Laptop not found"}
```

Database connection, configuration, or query failures on either endpoint return
HTTP **503** with:

```json
{"detail": "Database unavailable"}
```

## Try it locally

From the repository root, with the Compose services running:

```sh
make db-migrate
make import-preview ONLY="customers laptops"
make import ONLY="customers laptops"
curl http://localhost:8000/laptops
curl --get --data-urlencode 'query=lt-104' http://localhost:8000/laptops
curl --get --data-urlencode 'query=no matching device' http://localhost:8000/laptops
curl http://localhost:8000/laptops/LT-1042
curl -i http://localhost:8000/laptops/UNKNOWN-999
```

The sample import stores 12 laptops; `LT-1042` belongs to `CUST-002` (West Quay
Accounting). `make seed` only inserts customers. See [data import](data-import.md)
for other import options.

## Tests

Run `make backend-test`; see [testing](testing.md) for prerequisites and isolation.
Endpoint cases are in [`test_laptop_api.py`](../server/tests/storage/test_laptop_api.py).
