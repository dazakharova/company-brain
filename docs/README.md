# Initial folder structure

| Folder | Purpose |
| --- | --- |
| `client/` | Electron application |
| `deploy/` | Server configuration for the proxy, API and database containers |
| `server/` | FastAPI server |
| `docs/` | Project documentation |
| `sample-data/` | Fictional demo data, agreements, and guides |

## Development guides

- [Deployment and operation](deployment.md): the three server containers, how they
  communicate, updates, backups, certificate renewal, and known limitations.
- [Python linting and formatting](backend-linting.md): Ruff installation, direct lint and
  format commands, and violation-fixing guidance.
- [Customer listing, search, and details API](customer-api.md): customer fields,
  associated laptops, HTTP contract, examples, errors, and automated API tests.
- [Laptop listing, search, and details API](laptop-api.md): device ID lookup,
  customer references, error responses, and automated API tests.
- [Agreement retrieval and PDF access API](agreement-api.md): customer agreement
  metadata, inclusive validity, PDF access, storage configuration, and tests.
- [Support-ticket retrieval API](ticket-api.md): ticket details, customer and
  laptop histories, UTC timestamps, nullable fields, errors, and automated tests.
- [Published guide API](guide-api.md): keyword search, Markdown retrieval,
  effective revision dates, relative links, and errors.
- [Customer storage and development data](customer-storage.md): schema setup,
  repeatable seeding, storage usage, and isolated integration tests.
- [Database migrations](database-migrations.md): versioned upgrades, existing
  database adoption, tests, and local/server administration.
- [Data import](data-import.md): CSV/JSON/Markdown imports, PDF storage,
  dry-run previews, and local/server usage.
- [MVP database schema](mvp-database-schema.md): implemented tables, relationship
  diagram, column definitions, and integrity rules for the complete MVP.
