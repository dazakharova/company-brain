# API reference

FastAPI exposes read-only JSON endpoints and agreement PDFs. Locally, the default
base URL is `http://localhost:8000`; use your configured `API_PORT` if different.
Swagger UI at `/docs` and OpenAPI at `/openapi.json` describe the live contract.

| Area | Endpoints | Details |
| --- | --- | --- |
| Health | `GET /health`, `GET /health/db` | Process liveness / database readiness |
| Customers | `GET /customers`, `GET /customers/{customer_id}` | [Search, fields, and associated laptops](customer-api.md) |
| Laptops | `GET /laptops`, `GET /laptops/{device_id}` | [Device ID search and details](laptop-api.md) |
| Agreements | `GET /customers/{customer_id}/agreements`, `GET /agreements/{agreement_id}/pdf` | [Validity, PDFs, and storage](agreement-api.md) |
| Tickets | `GET /tickets/{ticket_id}`, `GET /customers/{customer_id}/tickets`, `GET /laptops/{device_id}/tickets` | [Details and histories](ticket-api.md) |
| Guides | `GET /guides`, `GET /guides/{guide_id}`, `GET /guides/by-path` | [Search, revision dates, and links](guide-api.md) |

## Shared conventions

- Record IDs are exact, case-sensitive, and not trimmed. URL-encode IDs in paths;
  IDs over 64 characters return HTTP 422 with FastAPI's validation `detail` array.
- List endpoints return arrays without pagination. An empty successful search or
  an existing parent with no related records returns `[]`; an unknown parent
  returns 404. Endpoint guides specify ordering and search rules.
- Database connection, configuration, or query failures return HTTP 503 with
  `{"detail":"Database unavailable"}`. Failures are distinct from empty results
  and missing records. Errors exclude SQL, credentials, and driver details.
- Requests read persisted data; they do not create tables, seed, or import files.
  Apply migrations first: missing tables cause database errors.

`GET /health` returns `{"status":"ok"}` while the process responds.
`GET /health/db` runs a real `SELECT 1` with the app account and returns
`{"status":"ok","database":"ok"}`, or HTTP 503 on failure. Connections and reads
have short timeouts; the synchronous check runs in FastAPI's thread pool.

## Local usage and tests

Start the [development environment](development.md#first-setup) and import the
sample data before trying the examples in each endpoint guide. Run
`make backend-test` for isolated MariaDB/API tests; see [testing](testing.md)
for prerequisites and cleanup. Tests live under `server/tests/storage/`.

The deployed API's access limitations are listed in
[deployment](deployment.md#known-limitations).
