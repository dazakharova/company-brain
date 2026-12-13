# Company Brain documentation

## Use the app

- [Installation and first use](../README.md#install-the-desktop-app-for-testing)
- [Desktop packages](desktop-packaging.md): builds, configuration, and troubleshooting.
- [Sample data and demo scenarios](../sample-data/README.md)

## Develop

- [Development setup](development.md): local services, settings, and daily commands.
- [Desktop client](../client/README.md): architecture and security boundaries.
- [Testing](testing.md): local checks, disposable databases, and CI workflows.
- [Python linting and formatting](backend-linting.md)

## API reference

Start with the [API overview](api.md) for endpoints, shared conventions, and health checks.
The running API also provides Swagger UI at `/docs` and OpenAPI at `/openapi.json`.

- [Customers](customer-api.md): listing, search, and associated laptops.
- [Laptops](laptop-api.md): device ID search and details.
- [Agreements](agreement-api.md): validity, PDF access, and document storage.
- [Tickets](ticket-api.md): details and customer/laptop histories.
- [Guides](guide-api.md): search, historical revisions, and Markdown links.

## Data and database

- [Database schema](mvp-database-schema.md): tables, relationships, and constraints.
- [Database migrations](database-migrations.md): upgrades and schema changes.
- [Data import](data-import.md): batch formats, previews, and local/server imports.
- [Customer storage](customer-storage.md): Python interface and development seeding.

## Operate

- [Deployment and operation](deployment.md): architecture, health checks,
  updates, backups, certificate renewal, and known limitations.
- Container setup: [proxy](../deploy/proxy/README.md),
  [API](../deploy/api/README.md), [database](../deploy/db/README.md).
- [Verification records](verification-records.md): dated deployment and package
  evidence. These records describe past checks, not the current health of a service.
