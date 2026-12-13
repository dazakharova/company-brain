# Deployment and operation

This page explains how Company Brain runs on the school's servers and how to
operate it. It connects the detailed guides in [`deploy/`](../deploy) and `docs/`;
use [Operations](#operations) for routine tasks and the container guides for setup.

Local development (Docker Compose) is described in the [development guide](development.md).

## Overview

Company Brain is a desktop client (Electron) that reads customer, laptop, ticket,
agreement and guide data from a FastAPI backend, which stores it in MariaDB. On
the server, each of the three parts runs in its own LXC container on the school's
Proxmox host.

```mermaid
flowchart LR
    client["Electron client<br/>(any computer)"]
    subgraph proxmox["School Proxmox host (vamk.net)"]
        fwd["Port forwarding<br/>vamk.net:33001 to 10.0.3.101:80<br/>(run by the school)"]
        subgraph net["Internal network 10.0.3.0/24"]
            proxy["cb-proxy 10.0.3.101<br/>Nginx, TLS on port 80"]
            api["cb-api 10.0.3.102<br/>FastAPI on port 8000<br/>agreement PDFs on disk"]
            db["cb-db 10.0.3.103<br/>MariaDB on port 3306"]
        end
    end
    client -- "HTTPS" --> fwd --> proxy
    proxy -- "HTTP, internal" --> api
    api -- "MariaDB protocol, internal, no TLS" --> db
```

| Container | Hostname | Role | Internal IP | SSH (admin) | Public web port |
|---|---|---|---|---|---|
| cb-proxy | `harri-lamp-1` | Reverse proxy, TLS | `10.0.3.101` | `vamk.net:23001` | `33001`: the application's only entry point |
| cb-api | `harri-lamp-2` | FastAPI backend, PDF storage | `10.0.3.102` | `vamk.net:23002` | `33002`: nothing listens behind it |
| cb-db | `harri-lamp-3` | MariaDB | `10.0.3.103` | `vamk.net:23003` | `33003`: nothing listens behind it |

All three containers are Debian 13 with 1 CPU core, 512 MiB RAM and about 4 GB of
disk, cloned from the same school template.

**Port forwarding is run by the school, not by us.** The Proxmox host forwards
`vamk.net:2300x` to port 22 and `vamk.net:3300x` to port 80 of container *x*. We
cannot add, remove or change these forwards. Everything else, including the API
port 8000 and the database port 3306, is reachable only inside `10.0.3.0/24`.

## Design decisions

| Decision | Why |
|---|---|
| **Three containers: proxy, API, database.** | Separates service configuration and resource use; the proxy is the public application entry point. |
| **systemd on the server; Docker locally.** | The server containers have 512 MiB RAM each; services run directly to limit overhead. |
| **MariaDB 11.8 on the server, 11.4 locally.** | The server uses the school's preinstalled version; verify deployments against that version. |
| **TLS on proxy port 80.** | The school forwards the public web port to port 80, with no 443 forward. Plain HTTP receives 400; the client rejects redirects. |
| **Self-signed certificate with name constraints.** | The school controls the standard validation ports and DNS. The client explicitly trusts the bundled certificate. |
| **Dedicated, hardened API service user.** | `companybrain` has no login shell; root owns the code and environment file. The unit restricts filesystem, device, and kernel access. |
| **Alembic migrations.** | Tracks schema revisions and applies pending changes before updates start the API. |
| **PDF files with relative database paths.** | Keeps documents outside the database; the API serves them by agreement ID from a configured root. |
| **Limited database account bound to cb-api.** | Only `SELECT, INSERT, UPDATE, CREATE`; logins are restricted to `10.0.3.102`. |

## Access

Log in with SSH as root, for example `ssh root@vamk.net -p 23002` for cb-api. With
short names in `~/.ssh/config` (`cb-proxy`, `cb-api`, `cb-db` for ports 23001 to
23003) this becomes `ssh cb-api`. To add your own key, append your public key to
`/root/.ssh/authorized_keys` on each container.

Passwords (container root, MariaDB root, application account) are never written
to the repository, issues, pull requests or notes. The application password is
entered with `read -rs` in an interactive session; see
[`deploy/db/`](../deploy/db/README.md) and [`deploy/api/`](../deploy/api/README.md).

## Containers

### cb-proxy (10.0.3.101): Nginx

| | |
|---|---|
| Runs | Nginx 1.26, site `company-brain` |
| Listens on | `*:80` with TLS 1.2 and 1.3 only |
| User | master process as root (reads the key), workers as `www-data` |
| Configuration | `/etc/nginx/sites-available/company-brain` (from [`deploy/proxy/company-brain.conf`](../deploy/proxy/company-brain.conf)) |
| Certificate and key | `/etc/nginx/tls/` (folder 700); key root 600, never leaves the container |
| Disabled on purpose | Apache (including its phpMyAdmin), MariaDB |

Details: [`deploy/proxy/README.md`](../deploy/proxy/README.md).

### cb-api (10.0.3.102): FastAPI

| | |
|---|---|
| Runs | `company-brain-api.service`: uvicorn with FastAPI |
| Listens on | `10.0.3.102:8000` only (not `127.0.0.1`, not port 80) |
| User | `companybrain` (system user, no shell, no home) |
| Code | `/opt/company-brain` (Git checkout of `main`, owned by root), venv `/opt/company-brain/venv` |
| Configuration | `/etc/company-brain/api.env` (root 600, folder 700), read by systemd before it switches user |
| Data | agreement PDFs in `/var/lib/company-brain/documents` (root:companybrain, 750/640: readable, not writable by the service); database backups in `/root/backups` (root 600) |
| Disabled on purpose | Apache, MariaDB (the local copy from the template) |

Details: [`deploy/api/README.md`](../deploy/api/README.md).

### cb-db (10.0.3.103): MariaDB

| | |
|---|---|
| Runs | MariaDB 11.8 (Debian package) |
| Listens on | `127.0.0.1:3306` (local admin) and `10.0.3.103:3306` (internal network) |
| User | `mysql` (Debian default) |
| Configuration | `/etc/mysql/mariadb.conf.d/60-company-brain.cnf` (from [`deploy/db/`](../deploy/db/60-company-brain.cnf)); the Debian default `50-server.cnf` is unchanged |
| Data | database `company_brain` (utf8mb4) in the default data directory `/var/lib/mysql` |
| Disabled on purpose | Apache with phpMyAdmin (`apache2` and `apache-htcacheclean`); packages remain installed. Template welcome/info pages were removed from the web root. |

Details: [`deploy/db/README.md`](../deploy/db/README.md).

## How the parts communicate

Nginx forwards requests over internal HTTP to cb-api; MariaDB traffic stays on the
internal network without TLS. The application database account accepts logins only
from cb-api (`10.0.3.102`).

The proxy passes the original host, client address, and HTTPS scheme. Uvicorn trusts
forwarded headers only from `10.0.3.101`; see [API network configuration](../deploy/api/README.md#network-exposure).

TLS ends at cb-proxy. The public certificate in
[`deploy/proxy/company-brain.crt`](../deploy/proxy/company-brain.crt) is bundled
with the client and trusted only for `https://vamk.net:33001`. See
[client trust and fingerprint checks](../deploy/proxy/README.md#client-trust-electron)
and [source launch settings](development.md#use-a-hosted-api-from-source).

## Operations

Run server commands as root on the named container.

### Check that everything works

From your own computer, in the repository root:

```bash
C=deploy/proxy/company-brain.crt
curl --cacert $C https://vamk.net:33001/health        # {"status":"ok"}
curl --cacert $C https://vamk.net:33001/health/db     # {"status":"ok","database":"ok"}
curl --cacert $C 'https://vamk.net:33001/customers?query=quay'
```

If `/health` fails, look at cb-proxy first. If `/health` works and `/health/db`
fails, the API cannot reach the database: look at cb-db.

### Logs and restarts

| Container | Status and logs | Restart |
|---|---|---|
| cb-proxy | `systemctl status nginx`, `/var/log/nginx/access.log` and `error.log` | `nginx -t && systemctl reload nginx` (a reload keeps open connections) |
| cb-api | `systemctl status company-brain-api`, `journalctl -u company-brain-api -n 50 --no-pager` | `systemctl restart company-brain-api` |
| cb-db | `systemctl status mariadb`, `journalctl -u mariadb -n 50 --no-pager` | `systemctl restart mariadb` (the API answers `/health/db` with an error until it is back) |

The API service restarts itself 5 seconds after a crash (`Restart=on-failure`),
but not after `systemctl stop`. All services start on their own after a reboot.

### Update the API

After a reviewed change is merged to `main`, on cb-api, in this order:

1. Back up the database.
2. `git pull --ff-only` in `/opt/company-brain`.
3. Install `server/requirements.txt` into the venv.
4. `app.migrate upgrade`, then `app.migrate check`.
5. Copy the unit file, `daemon-reload`, restart.
6. Run the checks above.

The order matters: the new code must never run against an old schema. Commands:
[API update](../deploy/api/README.md#update). Migration details:
[database migrations](database-migrations.md).

Changes to the Nginx site or the MariaDB configuration are copied from `deploy/`
by hand, following the setup steps in the respective README.

### Backups

Back up the database and PDF folder before server changes; the PDFs are outside
the database dump. Backups are manual and stored on cb-api in `/root/backups`
(root-only). Copy both files off the container and compare checksums. The
[API update procedure](../deploy/api/README.md#update) contains the database dump
command; PDF and off-container commands follow below.

Dated backup and restore results are in [verification records](verification-records.md#backups-and-restore-2026-12-10).

PDF archive, on cb-api (the PDFs are not in the database dump):

```bash
A="/root/backups/documents-$(date +%F-%H%M).tar.gz"
(umask 077; tar -C /var/lib/company-brain -czf "$A" documents)
tar -tvzf "$A"
for f in /var/lib/company-brain/documents/agreements/*.pdf; do   # compare without unpacking
  [ "$(sha256sum < "$f")" = "$(tar -xOzf "$A" "${f#/var/lib/company-brain/}" | sha256sum)" ] && echo "OK $f" || echo "DIFF $f"
done
```

Copy off the container, on your own computer:

```bash
(umask 077; mkdir -p ~/company-brain-backups)
(umask 077; scp cb-api:/root/backups/<file> ~/company-brain-backups/)
```

Compare `sha256sum` on the server with `shasum -a 256` locally.

#### Restore test

Test dumps in a separate database before relying on them for recovery. Keep the
live `company_brain` database untouched during this procedure:

1. Transfer the dump from cb-api to cb-db without a stop in between, into a
   root-only folder, and compare checksums on both sides:
   `ssh cb-api 'cat /root/backups/<dump>' | ssh cb-db 'umask 077; mkdir -p /root/restore; cat > /root/restore/<dump>'`
2. On cb-db, as MariaDB root (password typed interactively with `mariadb -u root -p`),
   create `company_brain_restore_test` with the character set and collation of
   `company_brain`.
3. Load the dump: `mariadb -u root -p company_brain_restore_test < /root/restore/<dump>`.
   Use one client call per dump. Dumps from MariaDB 11.8 switch the client to
   sandbox mode in their first line, which blocks a later `SOURCE` in the same
   session.
4. Compare exact row counts (`COUNT(*)`) of all six tables and `CHECKSUM TABLE`
   with `company_brain`.
5. `DROP DATABASE company_brain_restore_test;` and delete `/root/restore`.

For a restore into `company_brain` itself, the dump replaces its tables
(`DROP TABLE IF EXISTS`): stop the API service first and take a fresh
dump before starting. A full live recovery remains unpractised; see the
[verification records](verification-records.md#backups-and-restore-2026-12-10).

### Import new data

The importer runs on cb-api as the service user, with a dry run first. It never
deletes records, and a second run of the same batch reports everything as
unchanged. New agreement PDFs must be in the document folder before their
metadata is imported. Commands, options and server steps:
[data import](data-import.md).

### Renew the certificate

The certificate expires on **2027-12-04**. Create a new one on cb-proxy, reload
Nginx, copy the public certificate into the repository and update the fingerprint
in the proxy README:
[new certificate](../deploy/proxy/README.md#new-certificate). Clients trusting the
old file fail until they use the new one. Rebuild and redistribute the desktop
packages after updating their bundled public certificate.

## Known limitations

| Limitation | Consequence |
|---|---|
| **The API has no authentication.** | Anyone who reaches `https://vamk.net:33001` and accepts the certificate can read all customer data. |
| **`/docs` and `/openapi.json` are public.** | The full API description is visible to anyone; Nginx forwards every path. |
| **No TLS between API and database.** | Queries and the password travel unencrypted inside `10.0.3.0/24`. Anyone with access to that network could read them. |
| **No firewall rules.** | Protection relies on bind addresses and the account's host binding. Firewall changes in the school environment need the teacher's approval, which we have not requested. |
| **Backups are manual.** There is no scheduled backup of the database or the PDF folder. | Changes made after the last manual backup are lost if cb-api or cb-db fails. |
| **One copy outside the containers**, made by hand on one admin's computer. | If that computer is lost and the containers fail, there is no backup left. There is no regular off-site copy. |
| **Restore tested only into a separate database.** A full recovery (rebuilding cb-api, unpacking the PDF archive, restoring into `company_brain`) has not been practised. | The dump and the archive are known to be complete, but the time and steps for a real recovery are not measured. |
| **Apache and phpMyAdmin are only disabled, not removed,** on cb-api, cb-db and cb-proxy. | `systemctl enable --now apache2` on cb-api or cb-db would make phpMyAdmin public again over plain HTTP (`vamk.net:33002` or `33003`). Removing the packages is possible but has not been done. |
| **The MariaDB root password from the school's container template is unchanged.** | root can only log in from localhost, so it requires a shell on cb-db; phpMyAdmin, which exposed a login over the internet, is disabled. |
| **One container per role, no redundancy.** | If any container or the Proxmox host is down, the whole application is down. |

## Where to find more

- [`deploy/proxy/README.md`](../deploy/proxy/README.md): Nginx setup, certificate details, client trust
- [`deploy/api/README.md`](../deploy/api/README.md): API setup, environment file, update, verification
- [`deploy/db/README.md`](../deploy/db/README.md): MariaDB listen address, account and privileges
- [Database migrations](database-migrations.md)
- [Data import](data-import.md)
- API references: [customers](customer-api.md), [laptops](laptop-api.md),
  [tickets](ticket-api.md), [agreements](agreement-api.md), [guides](guide-api.md)
