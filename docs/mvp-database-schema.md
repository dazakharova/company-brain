# Company Brain MVP database schema

This design covers the five core areas in the project requirements: customers, laptops, support tickets, PDF support agreements, and Markdown support guides. It uses the MariaDB database already configured in the project.

**Implementation status:** all five tables are defined in versioned migrations:
`0001_customers` and `0002_mvp_tables`. The customer definition still matches
`docs/images/customer-schema.png`. See [Database migrations](database-migrations.md)
to apply the schema locally or on the server. The [admin importer](data-import.md)
loads all five datasets. The [customer listing/search/details API](customer-api.md),
customer listing screen, and [laptop listing/search/details API](laptop-api.md)
are implemented. Customer details include associated laptops. The customer details
and laptop screens and the other APIs/screens remain separate work.

## Table overview

| Table | Purpose | Status |
| --- | --- | --- |
| `customers` | Customer organisations and their support contact details | Implemented |
| `laptops` | Customer laptop registry | Implemented |
| `support_tickets` | Customer support history, optionally linked to a laptop | Implemented |
| `support_agreements` | Customer agreement metadata and links to PDF files | Implemented |
| `support_guides` | Markdown guide revisions, including publication status and effective dates | Implemented |

## Entity relationship diagram

```mermaid
erDiagram
    customers ||--o{ laptops : owns
    customers ||--o{ support_tickets : has
    customers ||--o{ support_agreements : has
    laptops |o--o{ support_tickets : concerns

    customers {
        varchar(64) customer_id PK
        varchar(255) organisation_name
        varchar(254) support_email
        varchar(255) site
    }

    laptops {
        varchar(64) device_id PK
        varchar(64) customer_id FK
        varchar(100) manufacturer
        varchar(255) model
        varchar(255) serial_number
        varchar(255) operating_system
        varchar(255) site
        varchar(32) status
    }

    support_tickets {
        varchar(64) ticket_id PK
        varchar(64) customer_id FK
        varchar(64) device_id FK "nullable"
        datetime opened_at "UTC"
        varchar(255) title
        text description
        varchar(32) status
        text resolution "nullable"
    }

    support_agreements {
        varchar(64) agreement_id PK
        varchar(64) customer_id FK
        varchar(255) title
        varchar(64) support_plan
        date valid_from
        date valid_until
        varchar(1024) pdf_path
    }

    support_guides {
        varchar(64) guide_id PK "composite key with version"
        varchar(32) version PK "composite key with guide_id"
        varchar(255) title
        longtext content_markdown
        varchar(32) status
        date effective_from "nullable for drafts"
        date effective_until "nullable"
        date updated "nullable source metadata"
        varchar(512) source_path UK
    }
```

`PK` = primary key, `FK` = foreign key, and `UK` = unique key. A primary key may contain multiple columns. In the diagram, `||` means exactly one, `|o` means zero or one, and `o{` means zero or many.

Support guides are shared company knowledge. They do not need a customer foreign key. Each row in `support_guides` represents one revision of a guide.

## Column definitions

### customers

Matches the existing table exactly. All four columns are required.

| Key | Column | MariaDB type | Constraints | Meaning / example |
| --- | --- | --- | --- | --- |
| PK | `customer_id` | `VARCHAR(64)` | `NOT NULL`; case-sensitive | Stable customer ID, e.g. `CUST-002` |
| | `organisation_name` | `VARCHAR(255)` | `NOT NULL` | `West Quay Accounting` |
| | `support_email` | `VARCHAR(254)` | `NOT NULL` | `it@westquay.example` |
| | `site` | `VARCHAR(255)` | `NOT NULL` | Customer office or site, e.g. `Central Office` |

Organisation names, email addresses, and sites are not unique identifiers and may be shared between customers.

### laptops

One row per customer laptop. Fields map directly to `sample-data/data/laptops.csv`.

| Key | Column | MariaDB type | Constraints | Meaning / example |
| --- | --- | --- | --- | --- |
| PK | `device_id` | `VARCHAR(64)` | `NOT NULL`; case-sensitive | `LT-1042` |
| FK | `customer_id` | `VARCHAR(64)` | `NOT NULL`; references `customers.customer_id` | Laptop owner, e.g. `CUST-002` |
| | `manufacturer` | `VARCHAR(100)` | `NOT NULL` | `Dell` |
| | `model` | `VARCHAR(255)` | `NOT NULL` | `Latitude 5450` |
| | `serial_number` | `VARCHAR(255)` | `NOT NULL` | `EI-SAMPLE-1042` |
| | `operating_system` | `VARCHAR(255)` | `NOT NULL` | `Windows 11 Pro` |
| | `site` | `VARCHAR(255)` | `NOT NULL` | Laptop location, e.g. `Central Office` |
| | `status` | `VARCHAR(32)` | `NOT NULL`; allowed values below | `active`, `in_repair`, or `retired` |

The schema includes `UNIQUE (customer_id, device_id)` as the target for the ticket foreign key described below. The primary key already makes `device_id` globally unique; this additional key allows a ticket's laptop and customer to be checked together.

Keep the laptop's `site` separately from the customer's `site`: a laptop can be located at another office. Serial number uniqueness is not required by the supplied specification, so this design does not add that constraint.

### support_tickets

One row per ticket. Fields map directly to `sample-data/data/support-tickets.json`.

| Key | Column | MariaDB type | Constraints | Meaning / example |
| --- | --- | --- | --- | --- |
| PK | `ticket_id` | `VARCHAR(64)` | `NOT NULL`; case-sensitive | `HD-230` |
| FK | `customer_id` | `VARCHAR(64)` | `NOT NULL`; references `customers.customer_id` | Customer receiving support |
| FK | `device_id` | `VARCHAR(64)` | `NULL` allowed; part of the composite foreign key below | Related laptop, e.g. `LT-1042`; absent for account-only tickets |
| | `opened_at` | `DATETIME` | `NOT NULL`; stored in UTC | Source `2026-11-20T17:30:00+02:00` becomes `2026-11-20 15:30:00` |
| | `title` | `VARCHAR(255)` | `NOT NULL` | `Laptop fails on Friday evening` |
| | `description` | `TEXT` | `NOT NULL` | Problem description and reported circumstances |
| | `status` | `VARCHAR(32)` | `NOT NULL`; allowed values below | `open` or `resolved` |
| | `resolution` | `TEXT` | `NULL` allowed; required when resolved | Resolution text; `NULL` for unresolved sample tickets |

Use both of these foreign keys:

| Columns in `support_tickets` | Reference | Purpose |
| --- | --- | --- |
| `customer_id` | `customers (customer_id)` | Every ticket must have a valid customer, including tickets without a laptop |
| `(customer_id, device_id)` | `laptops (customer_id, device_id)` | A linked laptop must belong to the same customer as the ticket |

When `device_id` is `NULL`, the composite foreign key does not require a laptop; the separate customer foreign key still applies. For example, ticket `HD-210` belongs to `CUST-003` and has no laptop.

Convert offset-aware source timestamps to UTC before inserting them. `DATETIME` itself does not retain a time zone. Convert to `Europe/Helsinki` when displaying local support times.

### support_agreements

One row per agreement PDF, including expired agreements. Fields map directly to `sample-data/data/agreement-index.csv`.

| Key | Column | MariaDB type | Constraints | Meaning / example |
| --- | --- | --- | --- | --- |
| PK | `agreement_id` | `VARCHAR(64)` | `NOT NULL`; case-sensitive | `AGR-002-2026B` |
| FK | `customer_id` | `VARCHAR(64)` | `NOT NULL`; references `customers.customer_id` | Customer covered by the agreement |
| | `title` | `VARCHAR(255)` | `NOT NULL` | `Premium IT support` |
| | `support_plan` | `VARCHAR(64)` | `NOT NULL` | Sample labels: `Standard`, `Business`, `Premium` |
| | `valid_from` | `DATE` | `NOT NULL` | `2026-10-01` |
| | `valid_until` | `DATE` | `NOT NULL`; on or after `valid_from` | `2027-09-30`; inclusive |
| | `pdf_path` | `VARCHAR(1024)` | `NOT NULL` | `agreements/agr-002-2026b.pdf`, relative to the configured document root |

Store the PDF file in persistent document storage and its relative path in MariaDB.
Local Compose mounts `sample-data/` at `/documents` by default. The importer
validates PDF references against the configured document root. The PDF-serving
endpoint is separate future API work; it should use the same persistent root.

Select an applicable agreement by customer and the relevant local calendar date: `valid_from <= date AND valid_until >= date`. Derive labels such as Current, Expired, and Upcoming from those dates; do not store a separate status that can become stale. Show all matching agreements if periods overlap rather than silently choosing one.

Keep agreement terms in the PDF for the MVP. A `support_plan` label alone does not establish loan entitlement or after-hours handling: the two sample Business agreements contain different wording. A separate plans or entitlements table is not required to open and read the correct agreement.

### support_guides

One row per guide revision imported from the Markdown files. The storage design
keeps Markdown content in MariaDB; the supplied `.md` files remain input fixtures.
An admin can update stored content by importing a prepared batch. The future guide
editor/search API should use MariaDB as its single maintenance location.

| Key | Column | MariaDB type | Constraints | Meaning / example |
| --- | --- | --- | --- | --- |
| PK, part 1 | `guide_id` | `VARCHAR(64)` | `NOT NULL`; case-sensitive; composite PK with `version` | Front matter `id`, e.g. `GUIDE-101` |
| PK, part 2 | `version` | `VARCHAR(32)` | `NOT NULL`; case-sensitive; composite PK with `guide_id` | Front matter version string, e.g. `2.0` |
| | `title` | `VARCHAR(255)` | `NOT NULL` | `Loan device policy` |
| | `content_markdown` | `LONGTEXT` | `NOT NULL` | Markdown body, excluding the parsed front matter |
| | `status` | `VARCHAR(32)` | `NOT NULL`; allowed values below | `published`, `archived`, or `draft` |
| | `effective_from` | `DATE` | `NULL` allowed only for drafts | `2026-11-16` for version `2.0` |
| | `effective_until` | `DATE` | `NULL` allowed; inclusive when present | `2026-11-15` for archived version `1.0`; `NULL` means no recorded end |
| | `updated` | `DATE` | `NULL` allowed | Optional source front matter `updated`, e.g. `2026-11-19` for draft `3.0` |
| UK | `source_path` | `VARCHAR(512)` | `NOT NULL`; unique; case-sensitive | `guides/current/loan-device-policy-v2.md` |

The primary key is **`(guide_id, version)`**, not `guide_id` alone. The sample pack contains six distinct guides and eight revisions, including three rows for `GUIDE-101`:

| Guide ID | Version | Status | Effective from | Effective until | Meaning |
| --- | --- | --- | --- | --- | --- |
| `GUIDE-101` | `1.0` | `archived` | `2026-01-01` | `2026-11-15` | Historical pickup point: Office A |
| `GUIDE-101` | `2.0` | `published` | `2026-11-16` | `NULL` | Current pickup point: Office B |
| `GUIDE-101` | `3.0` | `draft` | `NULL` | `NULL` | Proposed pickup point: Office C; not effective |

Ordinary searches include only `published` revisions whose effective period contains the requested date. Historical searches may explicitly include `archived` revisions valid on that date. Drafts never supply current guidance. Select revisions by status and dates, rather than by the largest version string. Publishing or importing revisions must reject overlapping effective periods among published or archived revisions of the same guide; enforce this in a transaction in the application.

Retain `source_path` to resolve relative links in Markdown. For example, `after-hours-support.md` inside a guide under `guides/current/` resolves to `guides/current/after-hours-support.md`. Use the matching database row to open the target guide and render headings, lists, and links in the client. The source path is import and link metadata; it is not a second editable copy of the guide body.

## Relationships and integrity rules

| Parent | Child | Cardinality | Rule |
| --- | --- | --- | --- |
| `customers` | `laptops` | One to zero or many | Every laptop belongs to exactly one customer |
| `customers` | `support_tickets` | One to zero or many | Every ticket belongs to exactly one customer |
| `customers` | `support_agreements` | One to zero or many | Every agreement belongs to exactly one customer |
| `laptops` | `support_tickets` | One laptop to zero or many tickets | A ticket references zero or one laptop, belonging to its customer |
| Guide identity within `support_guides` | Revisions within `support_guides` | One guide ID to one or more revisions | Each `(guide_id, version)` pair is unique; no separate parent table is needed for the MVP |

Use InnoDB and `utf8mb4`, matching the existing customer table. New identifiers and their foreign-key columns should use `utf8mb4_bin`, matching `customers.customer_id`; use the same case-sensitive collation for `version` and `source_path`. Other text can use the existing `utf8mb4_unicode_ci` default.

The foreign keys use `ON DELETE RESTRICT` and `ON UPDATE RESTRICT`. Stable IDs
and restrictive deletes protect linked records and ticket history. Laptop
ownership transfers are outside this MVP: the importer rejects changes to an
existing laptop's customer, preserving historical ownership.

### Database checks

| Table | Check |
| --- | --- |
| `laptops` | `status IN ('active', 'in_repair', 'retired')` |
| `support_tickets` | `status IN ('open', 'resolved')` |
| `support_tickets` | `status <> 'resolved' OR (resolution IS NOT NULL AND CHAR_LENGTH(TRIM(resolution)) > 0)` |
| `support_agreements` | `valid_until >= valid_from` |
| `support_guides` | `status IN ('published', 'archived', 'draft')` |
| `support_guides` | `status = 'draft' OR effective_from IS NOT NULL` |
| `support_guides` | `effective_until IS NULL OR (effective_from IS NOT NULL AND effective_until >= effective_from)` |

These status lists cover the supplied samples. Agree additional states and update validation before introducing them. Application validation should also reject blank required strings and enforce column length limits. Missing device IDs and resolutions must be SQL `NULL`, not empty strings or the text `"null"`.

### Indexes

Primary keys and the guide source-path unique key are listed in the column definitions. The migration includes the following indexes for relationships and common lookups:

| Table | Index columns | Purpose |
| --- | --- | --- |
| `laptops` | `UNIQUE (customer_id, device_id)` | List a customer's laptops and support the composite ticket foreign key |
| `support_tickets` | `(customer_id, device_id)` | Support the composite foreign key |
| `support_tickets` | `(customer_id, opened_at)` | Customer ticket history by date |
| `support_tickets` | `(device_id, opened_at)` | Laptop ticket history by date |
| `support_agreements` | `(customer_id, valid_from, valid_until)` | Agreement lookup by customer and validity period |
| `support_guides` | `(status, effective_from)` | Filter published or historical guide revisions |

Customer and device ID lookups use their primary keys. For the small MVP dataset, keyword searches can scan organisation names or guide titles and Markdown bodies. A separate search-index table is not needed.

## MVP coverage and sample verification

| Required user task | Tables used |
| --- | --- |
| Find a customer by organisation name or customer ID | `customers` |
| Find a laptop and identify its customer | `laptops` → `customers` |
| View a customer's laptops, agreements, and tickets | `customers` → `laptops`, `support_agreements`, `support_tickets` |
| View a laptop's previous tickets | `laptops` → `support_tickets` |
| Open the agreement applicable to a support request | `support_agreements`, filtered by customer and date, then open `pdf_path` |
| Search and render the current support guide | `support_guides`, filtered by publication status and effective dates |

Import customers before laptops and agreements, and laptops before tickets. Guide imports are independent. Import each agreement PDF and validate its path alongside its metadata. Preserve guide revisions rather than overwriting rows with the same guide ID.

| Sample input | Expected rows | Important case |
| --- | --- | --- |
| `data/customers.csv` | 3 customers | Matches the existing development fixtures |
| `data/laptops.csv` | 12 laptops | `LT-1042` belongs to `CUST-002` |
| `data/support-tickets.json` | 9 tickets | `HD-210` and `HD-221` have no laptop; open tickets have no resolution |
| `data/agreement-index.csv` | 4 agreements | Keep both `AGR-002-2026A` and `AGR-002-2026B` |
| `guides/**/*.md` | 8 revisions across 6 guide IDs | Keep all three `GUIDE-101` versions |

For the Friday scenario on **20 November 2026**, `LT-1042` leads to `CUST-002`, agreement `AGR-002-2026B`, earlier ticket `HD-218`, and open ticket `HD-230`. Published loan policy `GUIDE-101` version `2.0` and after-hours guide `GUIDE-103` provide the relevant guidance. The database must not substitute archived loan policy `1.0` or draft `3.0` for the current policy.

## Optional features outside this schema

The requirements make RAG and guide editing/publishing extensions optional. The sample pack also labels loan inventory and the shift handover as optional input. The five tables above cover the required lookup and reading workflows.

| Optional extension | Possible future storage | Why it is separate from the MVP |
| --- | --- | --- |
| Loan stock and allocation management | Loan devices, inventory observations, and loan allocations | The required scenario asks the technician to check coverage and guidance; an old stock snapshot cannot confirm availability or a booking |
| Structured ticket handovers | Ticket notes or handover records | Not part of the required ticket fields; the sample TXT is supplementary evidence |
| Wiki editing workflow | Additional publishing or audit metadata as needed | Reading current guides is required; a guide editor and approval workflow are extensions |
| RAG | Document sections and retrieval indexes as needed | Keyword guide search and PDF opening satisfy the core requirements |
| Staff sign-in and roles | Users, roles, and permissions if added to the scope | No staff identity or authentication schema is specified in the supplied MVP requirements |
