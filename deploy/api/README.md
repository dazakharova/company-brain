# API LXC (FastAPI backend)

Setup of the API container for issue #24. The full deployment guide follows in #26.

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

Each container has a public web port (`vamk.net:330xx`) that forwards to its port 80. On the API container nothing listens on port 80: Apache is disabled. uvicorn binds to the internal IP `10.0.3.102` only, so the API is reachable from the other containers but not from the internet and not on `127.0.0.1`. The reverse proxy on `10.0.3.101` (#25) is the public entry point.

uvicorn trusts the `X-Forwarded-For` and `X-Forwarded-Proto` headers only from the proxy (`--forwarded-allow-ips 10.0.3.101`). Without this it trusts only `127.0.0.1`: logs would show the proxy instead of the client, and URLs the API builds (for example FastAPI's trailing-slash redirect) would start with `http://`. Do not use `*`: anyone reaching port 8000 directly could then fake their address.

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
cut -d= -f1 /etc/company-brain/api.env     # names only: DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD
stat -c '%U %a' /etc/company-brain/api.env # root 600
```

Run step 4 in your own interactive SSH session (`ssh -t …`), not through a tool or a script that logs output. `read -rs` does not echo the input, and `printf` is a shell builtin, so the password never appears as a process argument or in the shell history. The letters-and-digits rule is the same as in [`deploy/db/`](../db/README.md).

systemd reads `api.env` as root before it switches to `companybrain`, so the file can stay root-only.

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
run_as_api app.init_db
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

After a reviewed change is merged to `main`:

```bash
git -C /opt/company-brain pull --ff-only
git -C /opt/company-brain log -1 --oneline
/opt/company-brain/venv/bin/pip install --no-cache-dir -r /opt/company-brain/server/requirements.txt
run_as_api app.init_db        # see the note on migrations below
systemctl restart company-brain-api
```

Then run the checks under [Verification](#verification).

Schema changes: once the versioned migrations from #18 are on `main`, replace `app.init_db` with `app.migrate upgrade` and `app.migrate check` as described in [docs/database-migrations.md](../../docs/database-migrations.md) (section "Server deployment", including the database backup before upgrading). Use the `run_as_api` helper from step 5 for both commands so they get the service's database variables.

## Verification

```bash
systemctl is-active company-brain-api                 # active
ss -tlnp | grep -E ':(80|3306|8000) '                 # only 10.0.3.102:8000
curl -sS http://10.0.3.102:8000/health                # {"status":"ok"}
curl -sS http://10.0.3.102:8000/health/db             # {"status":"ok","database":"ok"}
curl -sS 'http://10.0.3.102:8000/customers?query=quay'
journalctl -u company-brain-api -n 20 --no-pager
```

## Notes

Verified on 2026-12-04 (commit `8756a62`):

- `/health`, `/health/db` and `/customers` return 200 on `10.0.3.102:8000`, also from the proxy container. `127.0.0.1:8000` and port 80 refuse connections.
- `kill -9` on the main process: systemd logs `status=9/KILL` and restarts the service after 5 seconds (`Restart=on-failure`).
- After a reboot of the container the service starts on its own; Apache and MariaDB stay off.
- `vamk.net:8000` and `vamk.net:33002` refuse connections from outside.
- All hardening options in the unit work in this LXC; `systemd-analyze security` rates the unit 3.3 ("OK").
- The service uses about 32 MiB of RAM.

Open: PyMySQL connects to MariaDB without TLS. The traffic stays on the internal network `10.0.3.0/24`. Whether to enable TLS between API and database is not decided yet.
