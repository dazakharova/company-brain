# Verification records

These are historical records moved from the setup and operation guides. They
preserve the dates, results, limitations, and pending work reported at the time;
no service or package checks were rerun during the documentation cleanup. Use [testing](testing.md)
and [deployment](deployment.md) for current procedures, and CI for later results.

## Server deployment

### API container

Verified on 2026-12-04 (commit `8756a62`):

- `/health`, `/health/db` and `/customers` return 200 on `10.0.3.102:8000`, also from the proxy container. `127.0.0.1:8000` and port 80 refuse connections.
- `kill -9` on the main process: systemd logs `status=9/KILL` and restarts the service after 5 seconds (`Restart=on-failure`).
- After a reboot of the container the service starts on its own; Apache and MariaDB stay off.
- `vamk.net:8000` and `vamk.net:33002` refuse connections from outside.
- All hardening options in the unit work in this LXC; `systemd-analyze security` rates the unit 3.3 ("OK").
- The service uses about 32 MiB of RAM.

Update verified on 2026-12-05 (`8756a62` to `1b31736`, versioned migrations from #18):

- The database backup was 2.5 KB with 3 development customer rows.
- `pip` added Alembic 1.20.1 and SQLAlchemy 2.1.9. Migration upgrade adopted the
  existing customer table and created the MVP tables; `check` reported `0002_mvp_tables`.
- After restart, health, database readiness, and customer search returned 200
  internally and through the proxy.
- The unit file was unchanged; copying it and running `daemon-reload` were added
  to the [update procedure](../deploy/api/README.md#update) afterwards.

### Database container

- Verified on 2026-12-01: from the API container `CURRENT_USER()` returns `company_brain_app@10.0.3.102` and `SHOW GRANTS` lists exactly `SELECT, INSERT, UPDATE, CREATE ON company_brain.*` (plus the default `USAGE ON *.*`). The proxy container is rejected with error 1130.
- The MariaDB 11.8 command line client uses TLS by default. Without a password it rejects the server's self-signed certificate; with the password login it connects without extra flags. PyMySQL in the backend connects without TLS unless configured. Traffic stays on the internal network; whether to enable TLS was recorded as open.
- Disabled on 2026-12-11: `apache2` and `apache-htcacheclean` are inactive and disabled, nothing listens on port 80, `vamk.net:33003` refuses connections. MariaDB stays active on `10.0.3.103:3306`, and `/health/db` through the proxy returns ok. The template's `info.php` was moved out of the web root on 2026-12-04 and `index.php` was deleted on 2026-12-11; only the `phpmyadmin` symlink is left in `/var/www/html`. Checked again after a reboot of cb-db on 2026-12-11: Apache stays inactive, MariaDB starts on its own, `vamk.net:33003` refuses connections, and `/health/db` returns ok.
- The MariaDB root password from the school's container template is unchanged. root can only log in from localhost, so it requires a shell on cb-db; phpMyAdmin, which exposed a login over the internet, is disabled.

### Proxy container

The `NODE_EXTRA_CA_CERTS` result below describes the transport tested on that
date. Current source and packaged launches use the scoped bundled trust anchor
in [client trust](../deploy/proxy/README.md#client-trust-electron).

Verified on 2026-12-04:

- From outside: `/health`, `/health/db` and `/customers?query=quay` return 200 over HTTPS. Plain HTTP on 33001 returns 400 without a `Location` header. TLS 1.1 is refused. Without the certificate, curl and Electron reject the connection.
- Electron 45.5.0 (Node 24.22): the unchanged `client/src/main/customers.cjs` loads customers from `https://vamk.net:33001` with `NODE_EXTRA_CA_CERTS`, and fails with `DEPTH_ZERO_SELF_SIGNED_CERT` without it.
- After a reboot of the container Nginx starts on its own; Apache and MariaDB stay off. The container uses about 30 MiB of RAM.
- Forwarded headers: Nginx sends `X-Forwarded-For` and `X-Forwarded-Proto`. The API service trusts them from `10.0.3.101` only (`--forwarded-allow-ips`, PR #41), so its logs show the client address and FastAPI's trailing-slash redirect points to `https://vamk.net:33001/…`. Verified on 2026-12-04; a request with a fake `X-Forwarded-For` sent directly from another container keeps its own address.

### Network and template services

Recorded internet reachability (2026-12-10, cb-db updated 2026-12-11):

- `https://vamk.net:33001`: the API through Nginx. This is the only address the
  client uses.
- `vamk.net:23001` to `23003`: SSH, key or password login as root.
- `vamk.net:33002` and `vamk.net:33003`: no answer (Apache is disabled on cb-api
  and cb-db).

All three containers also ran Postfix from the template, listening on
`localhost:25` only (checked 2026-12-01). It is not used.

### First full data import

The first server import on 2026-12-10 (main `7ca541e`) inserted 12 laptops,
4 agreements, 9 tickets and 8 guide revisions; the 3 customers from `app.seed`
matched `customers.csv` and stayed unchanged.

### Backups and restore, 2026-12-10

| What | Recorded status |
|---|---|
| Database dump | Taken on cb-api on 2026-12-05 (before the first migration), 2026-12-10 (before the first import) and 2026-12-10 (with all imported data). Files in `/root/backups` (root 600). Commands: [API update, step 1](../deploy/api/README.md#update). |
| PDF folder | Archived on 2026-12-10 as `/root/backups/documents-<date>.tar.gz` (root 600). The archive keeps owner and modes; the checksums of all four PDFs read from the archive match the originals. |
| Copy outside the container | On 2026-12-10 the dump with data and the PDF archive were copied with `scp` to an admin's computer (folder 700, files 600, checksums compared). Not in the repository. |
| Restore | Tested on 2026-12-10 into a separate database on cb-db, see [Restore test](deployment.md#restore-test). |

- The dumps contain no `USE` or `CREATE DATABASE`, so they load only into the
  database named on the command line.
- Dump before the import: 6 tables; `alembic_version` 1 row (`0002_mvp_tables`),
  `customers` 3 rows, the other tables empty, as expected for that time.
- Fresh dump: all six tables have the same row counts as the live database
  (`alembic_version` 1, `customers` 3, `laptops` 12, `support_agreements` 4,
  `support_guides` 8, `support_tickets` 9). `CHECKSUM TABLE` matched for the five
  data tables; `alembic_version` (one row) was compared by value.

A restore into the live database had not been performed. See the [restore test
procedure](deployment.md#restore-test) and recovery limitations in the deployment guide.

## Desktop packages

The table and test totals below were recorded in the packaging work on
2026-12-11 for version **0.1.0**. Planned/pending entries reflect that record;
check later CI runs or add a new dated entry before claiming further verification.

| Environment | Recorded result for 0.1.0 |
| --- | --- |
| macOS 26.6.2, build 25G83, arm64 (local machine), 2026-12-11 | Rebuilt DMG/ZIP after merging main's agreements/tickets features; deep/strict `codesign` verification passed. Packaged fixture/deployed-HTTPS workflows, agreements, customer/laptop tickets, PDF download/retry and system viewer handoff passed with `--require-pdf-viewer`. Startup API override, restart and ignored legacy configuration passed. User confirmed an earlier DMG installed and launched successfully; the revised DMG still needs a manual installation check. |
| Windows x64 cross-build on the same Mac, 2026-12-11 | EXE installer and ZIP build passed. ASAR contents, production dependencies, certificate and name/version inspected; executable confirmed x86-64. Not executed on Windows. |
| Teammate's macOS 27.2.1, Apple Silicon | Planned; OS version supplied by teammate. Package installation and workflows still need verification there. |
| Windows 11 x64 | Planned; record `winver` version/build and test results on a Windows 11 PC/VM. |
| macOS 13.0 minimum | Declared runtime minimum; not tested on that OS. |
| GitHub macOS 15 arm64 / Windows Server 2025 x64 | Workflow configured; results pending a remote run. |

Also passed on the local Mac on 2026-12-11: lint, all 35 unit/HTTP tests,
the existing disposable Docker/Electron full-stack integration suite, and the
read-only Electron deployed TLS checks (`health`, `health/db`, customers, laptops,
guides, customer agreements/tickets, laptop tickets and agreement PDF download).
Plain Node fetch without the bundled trust anchor rejected the self-signed
connection as expected. `npm audit --omit=dev` reported zero vulnerabilities;
the stable build toolchain has 12 development-only findings (11 moderate, one high).
