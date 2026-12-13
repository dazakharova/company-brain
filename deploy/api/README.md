# API LXC (FastAPI backend)

Setup and operation of the API container. How the three containers fit together is described in [Deployment and operation](../../docs/deployment.md).

| | |
|---|---|
| Container | `harri-lamp-2`, internal IP `10.0.3.102`, SSH port 23002 |
| OS | Debian 13, Python 3.13 (system package), 512 MiB RAM |
| Code | `/opt/company-brain` (Git clone, owned by root) |
| Python environment | `/opt/company-brain/venv` |
| Service user | `companybrain` (system user, no shell, no home) |
| Configuration | `/etc/company-brain/api.env` (root, mode 600, folder mode 700) |
| Service | `company-brain-api.service`, uvicorn on `10.0.3.102:8000` |
| Database | `company_brain` on `10.0.3.103:3306`, account `company_brain_app@10.0.3.102` (see [`deploy/db/`](../db/README.md)) |

## Files

- `company-brain-api.service`: systemd unit, copied to `/etc/systemd/system/`.
- `api.env.example`: template for `/etc/company-brain/api.env`. It contains the placeholder `__APP_PASSWORD__`, never a real password.

## Network exposure

The school's public web ports forward to container port 80. Apache is disabled
on cb-api, leaving that port unused. Uvicorn binds only to `10.0.3.102:8000`,
reachable from the other containers. The [reverse proxy](../proxy/README.md)
is the public application entry point.

Uvicorn trusts `X-Forwarded-For` and `X-Forwarded-Proto` only from the proxy
(`--forwarded-allow-ips 10.0.3.101`). This preserves the client address and public
HTTPS scheme. Keep the explicit address: `*` would allow forged headers from
other hosts reaching the API directly.

## Setup steps (as root on the API LXC)

```bash
# 1. Free port 80 and RAM: the preinstalled Apache and local MariaDB are not used here
systemctl disable --now apache2 mariadb

# 2. Packages and service user
apt-get update
apt-get install -y python3-venv git curl
useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin companybrain

# 3. Code and Python environment (code stays owned by root; the service only reads it)
git clone https://github.com/dazakharova/company-brain.git /opt/company-brain
git -C /opt/company-brain log -1 --oneline
python3 -m venv /opt/company-brain/venv
/opt/company-brain/venv/bin/pip install --no-cache-dir -r /opt/company-brain/server/requirements.txt

# 4. Configuration without the password, then append the password
install -d -m 700 -o root -g root /etc/company-brain
(umask 077; grep -v '^DB_PASSWORD=' /opt/company-brain/deploy/api/api.env.example | grep -v '^#' > /etc/company-brain/api.env)
read -rs DB_PW                # paste the application password from the password manager
[[ "$DB_PW" =~ ^[A-Za-z0-9]{24,}$ ]] && printf 'DB_PASSWORD=%s\n' "$DB_PW" >> /etc/company-brain/api.env && echo written || echo "invalid, nothing written"
unset DB_PW
cut -d= -f1 /etc/company-brain/api.env     # names only, including COMPANY_BRAIN_DOCUMENT_ROOT
stat -c '%U %a' /etc/company-brain/api.env # root 600
```

Run step 4 in your own interactive SSH session (`ssh -t …`), not through a tool or a script that logs output. `read -rs` does not echo the input, and `printf` is a shell builtin, so the password never appears as a process argument or in the shell history. The letters-and-digits rule is the same as in [`deploy/db/`](../db/README.md).

systemd reads `api.env` as root before it switches to `companybrain`, so the file can stay root-only.

The environment template also sets `COMPANY_BRAIN_DOCUMENT_ROOT` to
`/var/lib/company-brain/documents`. Create this persistent directory and make PDFs
readable by `companybrain` before importing agreements. Existing deployments must
add the setting to their environment file and restart the API. The importer and
[agreement PDF API](../../docs/agreement-api.md) use the same root. Keep PDFs
separate from Git and retain old files when replacing agreement metadata.

```bash
# 5. Schema and development data, as the service user with the service's environment
run_as_api() {
  systemd-run --quiet --wait --pipe --collect \
    --uid=companybrain --gid=companybrain \
    -p EnvironmentFile=/etc/company-brain/api.env \
    -p WorkingDirectory=/opt/company-brain/server \
    -E PYTHONDONTWRITEBYTECODE=1 \
    /opt/company-brain/venv/bin/python -m "$@"
}
run_as_api app.migrate upgrade
run_as_api app.migrate check     # prints the head revision
run_as_api app.seed

# 6. Service
cp /opt/company-brain/deploy/api/company-brain-api.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/company-brain-api.service
systemctl daemon-reload
systemctl enable --now company-brain-api
```

`systemd-run` starts a one-off unit with the same user and `EnvironmentFile` as the service. The password is never loaded into the admin shell, and the run also proves that the service configuration can reach the database.

`app.seed` adds the three development customers only if they are missing.

## Update

After a reviewed change is merged to `main`, as root on the API LXC. Define the `run_as_api` helper from step 5 first if this is a new shell.

```bash
# 1. Back up the database, as the service user with the service's environment
install -d -m 700 /root/backups
(umask 077
 systemd-run --quiet --wait --pipe --collect --expand-environment=no \
   --uid=companybrain --gid=companybrain \
   -p EnvironmentFile=/etc/company-brain/api.env \
   /bin/sh -c 'MYSQL_PWD="$DB_PASSWORD" exec mariadb-dump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --single-transaction --no-tablespaces "$DB_NAME"' \
   > "/root/backups/company_brain-$(date +%F-%H%M).sql")
ls -l /root/backups/

# 2. Code and dependencies
git -C /opt/company-brain pull --ff-only
git -C /opt/company-brain log -1 --oneline
/opt/company-brain/venv/bin/pip install --no-cache-dir -r /opt/company-brain/server/requirements.txt

# 3. Schema migrations
run_as_api app.migrate upgrade
run_as_api app.migrate check     # prints the head revision, fails if migrations are pending

# 4. Unit file (it may have changed) and restart
cp /opt/company-brain/deploy/api/company-brain-api.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/company-brain-api.service
systemctl daemon-reload
systemctl restart company-brain-api
```

Then run the checks under [Verification](#verification).

Backup and update notes:

- Keep the dump command's quoting and `--expand-environment=no`: systemd must not
  expand the password into process arguments. `MYSQL_PWD` is set inside the
  one-off unit; the admin shell never loads the service credentials.
- `--single-transaction --no-tablespaces` permits a consistent InnoDB dump with
  the limited application account. The client's warning that certificate
  verification is disabled does not prevent the dump; see the TLS limitations below.
- Dumps contain `DROP TABLE IF EXISTS`. Restore through cb-db as MariaDB root;
  the app account has no `DROP` privilege. Use the [restore test](../../docs/deployment.md#restore-test)
  before a live recovery.
- Apply migrations before restarting. Copying a changed unit requires
  `daemon-reload`; see [migrations](../../docs/database-migrations.md#server-deployment).

## Verification

```bash
systemctl is-active company-brain-api                 # active
ss -tlnp | grep -E ':(80|3306|8000) '                 # only 10.0.3.102:8000
curl -sS http://10.0.3.102:8000/health                # {"status":"ok"}
curl -sS http://10.0.3.102:8000/health/db             # {"status":"ok","database":"ok"}
curl -sS 'http://10.0.3.102:8000/customers?query=quay'
journalctl -u company-brain-api -n 20 --no-pager
```

## Verification history and limitations

Dated results are in [verification records](../../docs/verification-records.md#api-container).
See [known limitations](../../docs/deployment.md#known-limitations) for API
authentication, internal database TLS, firewall, and recovery constraints.
