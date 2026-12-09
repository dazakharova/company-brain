# Support-ticket retrieval API

## Requests

These read-only endpoints retrieve imported records from MariaDB:

| Request | Behaviour |
| --- | --- |
| `GET /tickets/HD-230` | Retrieve one ticket by exact ticket ID |
| `GET /customers/CUST-002/tickets` | Retrieve the customer's ticket history |
| `GET /laptops/LT-1042/tickets` | Retrieve the laptop's ticket history |

All IDs are exact and case-sensitive; whitespace is not trimmed. URL-encode IDs
when building paths. IDs longer than 64 characters return HTTP **422** with
FastAPI's JSON validation `detail` array. SQL values are bound parameters;
quotes, `%`, `_`, and other special characters are treated literally.

Histories return JSON arrays, newest `opened_at` first, then ascending `ticket_id`
for equal timestamps using the database's case-sensitive ID collation. Both
`open` and `resolved` tickets are included. There is no pagination.

Customer histories match the ticket's `customer_id`, including account-only
tickets with no linked laptop. Laptop histories match the ticket's `device_id`,
excluding other laptops' tickets and tickets without a laptop, even when they
belong to the same customer. The existing composite foreign key ensures a linked
laptop belongs to the ticket's customer. No matches for an existing customer or
laptop return HTTP **200** with `[]`.

## Successful responses

HTTP **200** from `GET /tickets/HD-230` returns all eight agreed ticket fields:

```json
{
  "ticket_id": "HD-230",
  "customer_id": "CUST-002",
  "device_id": "LT-1042",
  "opened_at": "2026-11-20T15:30:00Z",
  "title": "Laptop fails on Friday evening",
  "description": "Laptop stays off with an approved charger connected directly. Customer needs a loan laptop for Monday morning. No loan unit has been allocated.",
  "status": "open",
  "resolution": null
}
```

Histories contain objects with these same fields. All fields are always present.
`device_id` is a string or JSON `null` for tickets without a laptop. `resolution`
is a string or JSON `null`; unresolved tickets need no resolution. Resolved
tickets require nonblank resolution text, enforced by the schema and importer.
The other fields are strings; `status` is `open` or `resolved`.

`opened_at` is ISO 8601 in UTC with an explicit `Z` suffix on every endpoint.
Imports normalize source offsets to UTC before storing timezone-naive MariaDB
`DATETIME` values. Retrieval restores that known UTC timezone without applying
the API host's or database session's local timezone. For example,
`2026-11-20T17:30:00+02:00` returns `2026-11-20T15:30:00Z`.
Clients can convert UTC to `Europe/Helsinki` for display.

Fields and relationships match the
[agreed database schema](mvp-database-schema.md#support_tickets).
For the supplied sample records, `LT-1042` has tickets `HD-230` and `HD-218`,
in that order. Customer `CUST-002` also has `HD-214` for `LT-1043`.
Ticket `HD-210` belongs to `CUST-003` with `device_id: null`.

## Errors

| Condition | Status | JSON body |
| --- | --- | --- |
| Unknown ticket ID | 404 | `{"detail": "Ticket not found"}` |
| Unknown customer in a history request | 404 | `{"detail": "Customer not found"}` |
| Unknown laptop in a history request | 404 | `{"detail": "Laptop not found"}` |
| Database connection, configuration, or query failure | 503 | `{"detail": "Database unavailable"}` |

Database failures are not reported as empty histories or unknown records.
Errors exclude credentials, connection details, SQL statements, and driver errors.
Requests do not create tables, import fixtures, or seed data. Apply migrations
before use; queries against missing tables return 503.

## Try it locally

From the repository root with Compose services running:

```sh
make db-migrate
make import-preview ONLY="customers laptops tickets"
make import ONLY="customers laptops tickets"
curl http://localhost:8000/tickets/HD-230
curl http://localhost:8000/tickets/HD-210
curl http://localhost:8000/customers/CUST-002/tickets
curl http://localhost:8000/laptops/LT-1042/tickets
curl http://localhost:8000/laptops/LT-1041/tickets
curl -i http://localhost:8000/tickets/UNKNOWN
```

Use the configured `API_PORT` if it differs from 8000. `LT-1041` exists but has
no sample tickets, so its history is `[]`. See [Data import](data-import.md) for
native runtime and server import commands. `make seed` only inserts customers.

The live [Swagger UI](http://localhost:8000/docs) and
[OpenAPI schema](http://localhost:8000/openapi.json) document all three endpoints
under `Tickets`, including response fields, nullability, parameters, and errors.

## Automated tests

Run from the repository root with Docker available:

```sh
make backend-check
make backend-test
```

Compose and backend CI automatically discover
`server/tests/storage/test_ticket_api.py`. Tests use real HTTP requests through
FastAPI/Uvicorn and an isolated, temporary MariaDB database.

Coverage includes all imported ticket fields, both statuses, exact customer and
laptop associations, null devices and resolutions, empty histories versus
unknown parents, newest-first ordering and tie-breaking, case-distinct IDs,
whitespace, Unicode, literal special characters and SQL injection input, ID length
validation, stored updates, UTC conversion across offset and date boundaries,
sanitized database errors and recovery, and the generated OpenAPI contract.
