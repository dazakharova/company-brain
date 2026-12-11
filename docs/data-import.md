# Data import

Locally, an admin runs `make import-preview` and `make import` from the repository
root; on the server, see [Run on the server](#run-on-the-server). Both run
`python -m app.import_data` in the API environment. It reads files, validates
them, compares records by ID, and saves the changes in one MariaDB transaction.
It runs only when requested, not at API startup.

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

On the API LXC (`10.0.3.102`), the importer runs from the deployed checkout
`/opt/company-brain` with the venv `/opt/company-brain/venv`, as the service user
`companybrain`, with the service's environment file `/etc/company-brain/api.env`.
Run the commands below as root on cb-api. Do not use `make` there: an admin shell
does not have the API environment, and loading `api.env` into it would expose the
database password to the shell. `systemd-run` starts a one-off unit that reads the
file itself, exactly like the API service. See [API deployment](../deploy/api/README.md).

1. Back up the database and update code, packages and schema as described in
   [API deployment](../deploy/api/README.md) and
   [database migrations](database-migrations.md).
2. Prepare document storage once. `api.env` must contain
   `COMPANY_BRAIN_DOCUMENT_ROOT=/var/lib/company-brain/documents`; restart the API
   after adding it. Documents belong to root and are readable only by the
   `companybrain` group, so the API and importer can read but not change them:

   ```bash
   install -d -m 755 -o root -g root /var/lib/company-brain
   install -d -m 750 -o root -g companybrain \
     /var/lib/company-brain/documents /var/lib/company-brain/documents/agreements
   install -m 640 -o root -g companybrain \
     /opt/company-brain/sample-data/agreements/*.pdf \
     /var/lib/company-brain/documents/agreements/
   systemctl restart company-brain-api
   ```

   For later batches, copy their PDFs into the same directory with the same
   `install` options before importing their agreement metadata.
3. Define a helper in the root shell:

   ```bash
   run_as_api() {
     systemd-run --quiet --wait --pipe --collect \
       --uid=companybrain --gid=companybrain \
       -p EnvironmentFile=/etc/company-brain/api.env \
       -p WorkingDirectory=/opt/company-brain/server \
       -E PYTHONDONTWRITEBYTECODE=1 \
       /opt/company-brain/venv/bin/python -m "$@"
   }
   ```

4. Preview, review the counts, then apply. The batch directory must be readable
   by `companybrain`; the sample batch in the checkout is:

   ```bash
   run_as_api app.import_data /opt/company-brain/sample-data --dry-run
   run_as_api app.import_data /opt/company-brain/sample-data
   run_as_api app.import_data /opt/company-brain/sample-data   # all "unchanged"
   ```

   The importer takes PDFs from `COMPANY_BRAIN_DOCUMENT_ROOT`, not from the batch.
   Add `--only customers laptops` or `--json` as needed.
5. Check through the proxy, for example
   `curl --cacert deploy/proxy/company-brain.crt https://vamk.net:33001/customers/CUST-002/agreements`
   and `/agreements/<agreement_id>/pdf` (`application/pdf`).

The first server import on 10.12.2026 (main `7ca541e`) inserted 12 laptops,
4 agreements, 9 tickets and 8 guide revisions; the 3 customers from `app.seed`
matched `customers.csv` and stayed unchanged.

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
