# Agreement retrieval and PDF access API

## Requests and metadata

| Request | Behaviour |
| --- | --- |
| `GET /customers/CUST-002/agreements` | Retrieve every agreement for this customer, ordered by ascending `agreement_id` |
| `GET /agreements/AGR-002-2026A/pdf` | Open the PDF associated with this agreement ID |

Both endpoints use exact, case-sensitive IDs without trimming whitespace. URL-encode
IDs when constructing request paths. IDs longer than 64 characters return HTTP 422
with FastAPI's validation `detail` array.

The customer endpoint reads the existing `support_agreements` metadata from MariaDB.
It returns HTTP 200 with a JSON array, for example on **2026-09-30 UTC**:

```json
[
  {
    "agreement_id": "AGR-002-2026A",
    "customer_id": "CUST-002",
    "title": "Business IT support",
    "support_plan": "Business",
    "valid_from": "2026-01-01",
    "valid_until": "2026-09-30",
    "is_current": true
  },
  {
    "agreement_id": "AGR-002-2026B",
    "customer_id": "CUST-002",
    "title": "Premium IT support",
    "support_plan": "Premium",
    "valid_from": "2026-10-01",
    "valid_until": "2027-09-30",
    "is_current": false
  }
]
```

All periods remain accessible: current, expired, and future agreements. Validity is
calculated once per request using today's **UTC date** and the inclusive rule
`valid_from <= today <= valid_until`. An agreement is current throughout its last
date, including one-day agreements. On 2026-10-01 UTC, the example's first agreement
becomes noncurrent and its second becomes current. No date-based filtering is applied.
An existing customer without agreements receives `[]`; an unknown customer receives
404. Metadata remains available even when document storage or a PDF is unavailable.

The PDF endpoint uses the agreement ID to look up its stored `pdf_path`. It returns
the original bytes as `application/pdf`, with `Content-Disposition: inline` and a
filename, allowing a browser or PDF viewer to open it. Expired and future agreement
PDFs use the same endpoint. Filesystem paths are excluded from metadata responses.
Requests do not create tables, import data, or seed records.

## Document storage configuration

Set **`COMPANY_BRAIN_DOCUMENT_ROOT`** to an absolute directory path in the API's
environment. The API requires this setting; it does not fall back to the working
directory, import batch, or sample data. Keep document storage readable by the API
service user and mount it read-only when using containers.

Local Compose already sets this variable to `/documents` and mounts the host's
`COMPANY_BRAIN_DOCUMENTS_DIR` there read-only. That host setting defaults to
`./sample-data`. For persistent local PDFs, set this in the repository `.env`:

```dotenv
COMPANY_BRAIN_DOCUMENTS_DIR=./runtime/documents
```

Then `pdf_path=agreements/agr-002-2026a.pdf` refers to
`/documents/agreements/agr-002-2026a.pdf` inside the API container. Apply mount changes
with `make up`. See [Data import](data-import.md) to configure new batches.

For native/server deployments, set, for example,
`COMPANY_BRAIN_DOCUMENT_ROOT=/var/lib/company-brain/documents` in the API environment
(the systemd deployment uses `/etc/company-brain/api.env`), create that directory,
and grant `companybrain` read access to PDFs and traverse access to parent directories.
Restart the API after changing its environment. Use the same root for imports;
`--document-root` on the importer overrides its environment for that command only
and does not configure the API. See [API deployment](../deploy/api/README.md).

Use the existing importer to validate and save agreement metadata. PDFs must already
exist; the importer does not copy files. Keep old PDFs when importing replacements,
and back up documents together with the database. Serving rechecks the `.pdf`
extension, PDF signature, and the importer's path restrictions: portable relative
paths only, no absolute paths or `..`, and resolved regular files must stay within
the configured root. Symlinks within the root are allowed; escapes are rejected.
Clients supply an agreement ID, never a document path.

## Errors

| Condition | HTTP status | JSON `detail` |
| --- | --- | --- |
| Unknown customer | 404 | `Customer not found` |
| Unknown agreement | 404 | `Agreement not found` |
| Missing PDF, directory, unsafe stored path, or invalid PDF | 404 | `Agreement PDF not found` |
| Missing/invalid document-root configuration, unavailable root, or unreadable PDF | 503 | `Document storage unavailable` |
| Database connection, configuration, or query failure | 503 | `Database unavailable` |

Error responses do not disclose paths, SQL, database connection details, or credentials.
An unknown agreement returns 404 even if storage is unconfigured.

## Local usage and tests

From the repository root with Docker running:

```sh
make up
make db-migrate
make import-preview ONLY="customers agreements"
make import ONLY="customers agreements"
curl http://localhost:8000/customers/CUST-002/agreements
curl -f -o agreement.pdf http://localhost:8000/agreements/AGR-002-2026A/pdf
make backend-check
make backend-test
```

Use the configured `API_PORT` if it differs from 8000. `make seed` only inserts
customers; use the importer for agreements. The supplied sample has two agreements
for CUST-002. Swagger UI at `/docs` and `/openapi.json` describe both endpoints under
`Agreements`, including metadata fields, binary PDF responses, and errors.

`server/tests/storage/test_agreement_api.py` is automatically discovered by the
existing isolated MariaDB test runner and backend CI. It covers imported metadata,
customer isolation, ordering, empty/unknown IDs, exact ID matching, validity
boundaries and one-day periods, PDF bytes and headers, all validity periods,
configured storage, missing/invalid/unreadable files, traversal and symlink escapes,
database failures/recovery, path parameter validation, and OpenAPI. Test documents
are temporary copies; the development database and original PDFs are untouched.
