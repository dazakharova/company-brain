# Deployment and operation

This page explains how Company Brain runs on the school's servers and how to
operate it. It connects the detailed guides in [`deploy/`](../deploy) and `docs/`;
follow the links for the full commands. Read it top to bottom once, then use the
[Operations](#operations) section as a reference.

Local development (Docker Compose) is described in the [root README](../README.md).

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
| cb-db | `harri-lamp-3` | MariaDB | `10.0.3.103` | `vamk.net:23003` | `33003`: Apache with phpMyAdmin (see [Known limitations](#known-limitations)) |

All three containers are Debian 13 with 1 CPU core, 512 MiB RAM and about 4 GB of
disk, cloned from the same school template.

**Port forwarding is run by the school, not by us.** The Proxmox host forwards
`vamk.net:2300x` to port 22 and `vamk.net:3300x` to port 80 of container *x*. We
cannot add, remove or change these forwards. Everything else, including the API
port 8000 and the database port 3306, is reachable only inside `10.0.3.0/24`.

What is reachable from the internet (checked 2026-12-10):

- `https://vamk.net:33001`: the API through Nginx. This is the only address the
  client uses.
- `vamk.net:23001` to `23003`: SSH, key or password login as root.
- `http://vamk.net:33003/phpmyadmin/`: phpMyAdmin on cb-db (HTTP 200).
- `vamk.net:33002`: no answer (Apache is disabled on cb-api).

## Design decisions

| Decision | Why |
|---|---|
| **Three layers in three containers**: proxy, API and database are separated. | Each container has one job and one exposed port, and only the proxy is public. A problem in one layer does not expose the others. |
| **No Docker on the server**: services run directly under systemd. Docker is used only for local development. | With 512 MiB RAM per container, a Docker daemon and images would use memory the services need; the API service uses about 32 MiB. |
| **MariaDB** as the database. | It is preinstalled on the school's containers (11.8). Local development uses MariaDB 11.4 in Docker, so changes are also tested on the server version during deployment. |
| **TLS on port 80 in the proxy**: Nginx speaks HTTPS on port 80, plain HTTP gets `400`, no redirect. | The school forwards exactly one web port per container, to port 80; there is no 443 forward. A redirect would reward cleartext requests, and the client rejects redirects anyway. |
| **Self-signed certificate** with name constraints, trusted explicitly by the client. | Let's Encrypt needs port 80 or 443 on the standard address (or control over the `vamk.net` DNS), which we do not have. |
| **systemd service with its own user and hardening**: `companybrain` has no shell and no home; the unit restricts the file system, devices and kernel access. | If the API is compromised, the attacker gets a user that cannot log in, cannot change the code (owned by root) and cannot read the configuration file (root 600). |
| **Alembic migrations** for every schema change. | The database records which revision it is on, so an update applies exactly the missing steps and `check` refuses to continue on an outdated schema. |
| **PDFs as files, relative path in the database**: agreement PDFs live in `/var/lib/company-brain/documents`, the database stores only `agreements/<file>.pdf`. | The database stays small and the dump fast; the API serves a file only by agreement ID from that one folder and never accepts a path from the client. |
| **Least privilege for the database account**: `company_brain_app` may log in only from `10.0.3.102` and has only `SELECT, INSERT, UPDATE, CREATE`. | A leaked password is useless from any other host (error 1130), and even the API cannot drop or delete data. |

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
| Listens on | `127.0.0.1:3306` (local admin, phpMyAdmin) and `10.0.3.103:3306` (internal network) |
| User | `mysql` (Debian default) |
| Configuration | `/etc/mysql/mariadb.conf.d/60-company-brain.cnf` (from [`deploy/db/`](../deploy/db/60-company-brain.cnf)); the Debian default `50-server.cnf` is unchanged |
| Data | database `company_brain` (utf8mb4) in the default data directory `/var/lib/mysql` |
| Still running from the template | Apache with phpMyAdmin on port 80 (public on 33003). The template's `info.php` was removed from the web root on 2026-12-04. |

Details: [`deploy/db/README.md`](../deploy/db/README.md).

All three containers also run Postfix from the template, listening on
`localhost:25` only (checked 2026-12-01). It is not used.

## How the parts communicate

| From | To | Protocol | Protection |
|---|---|---|---|
| Client | `vamk.net:33001` to cb-proxy port 80 | HTTPS | TLS with the self-signed certificate; the client rejects redirects |
| cb-proxy | `10.0.3.102:8000` | HTTP | internal network only |
| cb-api | `10.0.3.103:3306` | MariaDB protocol | internal network only, account bound to `10.0.3.102`, no TLS |

**Forwarded headers.** Nginx passes `Host` (with the public port),
`X-Forwarded-For` and `X-Forwarded-Proto: https`. uvicorn trusts these headers only
from `10.0.3.101` (`--forwarded-allow-ips` in the unit). The API logs therefore
show the real client address, and URLs the API builds start with
`https://vamk.net:33001`. A forged `X-Forwarded-For` sent directly from another
container is ignored.

**Database account.** `company_brain_app@10.0.3.102` can log in only from cb-api.
From any other host MariaDB refuses with error 1130 before it checks the password.

**Certificate and client trust.** TLS ends at the proxy. The certificate is
self-signed, valid until 2027-12-04, and its public part is in the repository as
[`deploy/proxy/company-brain.crt`](../deploy/proxy/company-brain.crt). The Electron
client makes its requests in the main process with Node's `fetch`, which ignores
the operating system's certificate store. Start it with:

```bash
cd client
NODE_EXTRA_CA_CERTS="$PWD/../deploy/proxy/company-brain.crt" \
COMPANY_BRAIN_API_URL=https://vamk.net:33001 \
npm start
```

`NODE_EXTRA_CA_CERTS` is read only at process start and not from `.env`. Before
trusting the file, compare its fingerprint with the server's, as described in
[Client trust](../deploy/proxy/README.md#client-trust-electron).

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

| What | Status |
|---|---|
| Database dump | Done on the server before each change: 2026-12-05 (before the first migration) and 2026-12-10 (before the first import). Files in `/root/backups` on cb-api. Commands: [API update, step 1](../deploy/api/README.md#update). |
| Restoring a dump | **Never done.** The dump starts each table with `DROP TABLE`, and the application account has no `DROP` privilege, so a restore must run on cb-db as MariaDB root. |
| PDF folder | **Never backed up.** The PDFs are not in the database dump. |

A possible PDF backup on cb-api, not yet run on the server:

```bash
(umask 077; tar -C /var/lib/company-brain -czf "/root/backups/documents-$(date +%F-%H%M).tar.gz" documents)
```

Both kinds of backup stay on cb-api. If that container is lost, so are the
backups; copy them off the container to keep them safe.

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
old file fail until they use the new one.

## Known limitations

| Limitation | Consequence |
|---|---|
| **The API has no authentication.** | Anyone who reaches `https://vamk.net:33001` and accepts the certificate can read all customer data. |
| **`/docs` and `/openapi.json` are public.** | The full API description is visible to anyone; Nginx forwards every path. |
| **No TLS between API and database.** | Queries and the password travel unencrypted inside `10.0.3.0/24`. Anyone with access to that network could read them. |
| **No firewall rules.** | Protection relies on bind addresses and the account's host binding. Firewall changes in the school environment need the teacher's approval, which we have not requested. |
| **Restoring a database backup has never been tested.** | We do not know for sure that a dump can be restored. |
| **The PDF folder is not backed up**, and the PDFs are not in the database dump. | Losing cb-api loses the agreement PDFs that are not also in `sample-data/`. Backups that exist are stored on the same container. |
| **phpMyAdmin on cb-db is public** (`http://vamk.net:33003/phpmyadmin/`, plain HTTP). | Its login page is reachable from the internet, and a login there would send the password unencrypted. Whether to disable it is still open. |
| **One container per role, no redundancy.** | If any container or the Proxmox host is down, the whole application is down. |

## Where to find more

- [`deploy/proxy/README.md`](../deploy/proxy/README.md): Nginx setup, certificate details, client trust
- [`deploy/api/README.md`](../deploy/api/README.md): API setup, environment file, update, verification
- [`deploy/db/README.md`](../deploy/db/README.md): MariaDB listen address, account and privileges
- [Database migrations](database-migrations.md)
- [Data import](data-import.md)
- API references: [customers](customer-api.md), [laptops](laptop-api.md),
  [tickets](ticket-api.md), [agreements](agreement-api.md)
