# Data import

An admin runs `make import-preview` and `make import` from the repository root.
These targets run `python -m app.import_data` in the API environment. It reads files,
validates them, compares records by ID, and saves the changes in one MariaDB
transaction. It runs only when requested, not at API startup.

## Run locally

From the repository root, with Docker running and your existing `.env` configured:

```sh
make up
make db-migrate
make import-preview
```

Review the preview, then save:

```sh
make import
```

Compose mounts `sample-data/` read-only at `/imports` (input files) and `/documents`
(PDF storage). An empty database receives 3 customers, 12 laptops, 4 agreements,
9 tickets and 8 guide revisions. Repeating the import leaves matching records unchanged.

Apply [versioned migrations](database-migrations.md) before importing. They manage
the schema; the importer requires InnoDB tables and never creates or alters them.
`make db-init` remains an alias for `make db-migrate`.

## Files and options

Keep these names and paths inside each batch directory:

| Dataset | File relative to the batch directory | Record identity |
| --- | --- | --- |
| Customers | `data/customers.csv` | `customer_id` |
| Laptops | `data/laptops.csv` | `device_id` |
| Agreements | `data/agreement-index.csv` | `agreement_id` |
| Tickets | `data/support-tickets.json` | `ticket_id` |
| Guides | `guides/**/*.md` | `(guide_id, version)` |

By default, all five datasets are required. To import only some:

```sh
make import-preview ONLY="customers laptops"
```

Use `make import` with the same options to apply. Add `IMPORT_JSON=1` for JSON output.
Run `make help` for all development commands. Direct Python/Docker commands remain available.
The same targets work from Windows PowerShell/Command Prompt with GNU Make,
and from macOS/Linux terminals. Windows recipes are selected inside the Makefile.

Use the fields in the [database schema](mvp-database-schema.md) and follow the
[sample formats](../sample-data/README.md):

- CSV: UTF-8, commas and unique headers. Each row is a complete record.
- Tickets: a JSON array; use `null` for absent devices/resolutions. Resolved tickets
  need a resolution. Timestamps include a UTC offset and are stored as UTC.
- Guides: YAML metadata followed by Markdown. Keep versions quoted and use a
  separate filename for each revision. Published/archived revisions need dates
  whose periods do not overlap; drafts remain separate.

Missing fields, blank required values, duplicate IDs, invalid dates/statuses and
broken customer/device links reject the batch. Links may reference records already
stored or included in the batch. Laptop ownership changes are not supported.
Optional inventory CSV/XLSX and the TXT handover are not imported.

## What happens to existing data

| Record in the incoming batch | Action |
| --- | --- |
| New ID | Insert |
| Existing ID, changed values | Update |
| Existing ID, identical values | Skip |
| Stored ID absent from the batch | Keep and report |

All validation finishes before writing. A write failure rolls back the batch.
Reports show counts, retained missing IDs and before/after values for updates.
Only one importer can run at a time.

Accepted files overwrite changed fields, so an old export can overwrite newer
edits. Review the dry run first; applying rechecks the current database. If the
connection fails during commit, run another dry run before retrying.

## New local batches and PDFs

Create `runtime/imports/new-batch/` with the layout above and
`runtime/documents/agreements/` for PDFs. These directories are ignored by Git.
Set the host directories in your existing `.env`:

```dotenv
COMPANY_BRAIN_IMPORT_DIR=./runtime/imports
COMPANY_BRAIN_DOCUMENTS_DIR=./runtime/documents
```

Apply the mount changes and preview the new batch:

```sh
make up
make import-preview BATCH=/imports/new-batch
```

PDFs must already exist in document storage before importing agreement metadata.
For example, `pdf_path=agreements/agr-002-2026b.pdf` refers to
`/documents/agreements/agr-002-2026b.pdf` in local Docker.

The importer checks readable files, safe paths and PDF signatures; it does not
copy PDFs or extract their text. Use a new filename for replacement PDFs, retain
old files, and back up documents alongside the database. The
[Agreement API](agreement-api.md) lists customer agreements and serves their PDFs
by agreement ID using the same configured document storage.

Document root priority: `--document-root`, then `COMPANY_BRAIN_DOCUMENT_ROOT`,
then the batch directory. Local Compose sets it to `/documents`.
The API requires `COMPANY_BRAIN_DOCUMENT_ROOT` to be an absolute directory and has
no batch-directory fallback; an importer `--document-root` override does not change
the running API's storage configuration.

## Run on the server

After API deployment (#24), use the same importer on the API LXC (`10.0.3.102`):

1. Deploy the reviewed code through Git and install `server/requirements.txt` in
   the API's Python environment. Do not copy your local database or `.env`.
2. Transfer batches using the configured SSH/SCP connection. Keep batches and
   PDFs in persistent directories readable by the API service user.
3. Run as that user with the API's `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and
   `DB_PASSWORD` environment. A shell does not automatically inherit service
   settings, and the script does not load `.env` itself.
4. Keep the shared Makefile in the repository root. Create an untracked
   `Makefile.local` there with the server's settings, for example:

   ```makefile
   API_RUNTIME = native
   PYTHON = /opt/company-brain/.venv/bin/python
   BATCH = /var/lib/company-brain/imports/new-batch
   DOCUMENT_ROOT = /var/lib/company-brain/documents
   ```

   Then run the same targets from the repository root:

   ```sh
   make db-migrate
   make db-check
   make import-preview
   make import
   ```

The paths above are examples; use the actual deployment paths from #24. No second
Makefile is needed. If the server uses Docker, keep `API_RUNTIME = docker` and use
paths inside its API container. `Makefile.local` is for runtime/path settings;
database credentials still come from the API environment.

For another batch, use `make import-preview BATCH=/path/to/batch`, then
`make import BATCH=/path/to/batch`. Only database/import targets switch runtime;
the other development targets continue to use local Docker, Python or npm.

Later batches need only file transfer and preview/apply, not another deployment
or API restart. Existing database permissions are sufficient; imports never delete records.

## Tests and errors

Run tests only against the disposable test database:

```sh
make backend-test
```

This target cleans up its test containers after success or failure. After an
interrupted run, use `make backend-test-clean`.

Exit codes: `0` success, `2` invalid input/arguments, `1` operational failure.
Errors go to stderr. Fix reported input errors or check database settings, table
setup and file permissions. Do not reset the database to fix an import error.
