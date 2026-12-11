# Database LXC (MariaDB)

Setup of the database container for issue #23. How the three containers fit together is described in [Deployment and operation](../../docs/deployment.md).

| | |
|---|---|
| Container | `harri-lamp-3`, internal IP `10.0.3.103`, SSH port 23003 |
| Database server | MariaDB 11.8 (preinstalled, Debian 13 package) |
| Database | `company_brain` (utf8mb4) |
| Application account | `company_brain_app@10.0.3.102` (API container only) |
| Port | 3306, internal network only (not forwarded to the internet) |
| Disabled on purpose | Apache with phpMyAdmin from the template (see [Web server from the template](#web-server-from-the-template)) |

## Files

- `60-company-brain.cnf`: copied to `/etc/mysql/mariadb.conf.d/`. MariaDB listens on `127.0.0.1` (local admin) and `10.0.3.103` (internal network). The Debian default `50-server.cnf` stays unchanged; files are read in name order, so `60-…` wins.
- `create-app-user.sql`: creates the database and the application account. It contains the placeholder `__APP_PASSWORD__`, never a real password.

## Privileges

The application account gets only what the backend code uses today:

| Privilege | Needed by |
|---|---|
| `SELECT` | customer list, search and detail queries |
| `INSERT`, `UPDATE` | `app.seed`, admin imports and Alembic migration history |
| `CREATE` | Initial migrations create MVP tables and version tracking, with inline indexes |

No `DROP`, `DELETE`, `ALTER` or global privileges. If a later issue needs one of them (for example `ALTER` for a schema change on an existing table), grant it in that issue.

See [Database migrations](../../docs/database-migrations.md) for versioned upgrades
from the API LXC. The initial customer/MVP revisions need no extra grants and can
adopt matching existing tables without clearing data. Later DDL revisions must
have their required migration privileges reviewed separately.

The [data import guide](../../docs/data-import.md) covers running imports from the
API LXC and keeping PDFs in persistent storage. Imports need no extra grants;
apply pending migrations before importing records.

The account is bound to the host `10.0.3.102`. A login from any other container fails with error 1130 (`Host … is not allowed to connect`). There is no firewall rule on port 3306; firewall changes in the school environment need the teacher's approval.

## Setup steps (as root on the database LXC)

```bash
# 1. Listen address
cp -p /etc/mysql/mariadb.conf.d/50-server.cnf /etc/mysql/mariadb.conf.d/50-server.cnf.bak-$(date +%F)
cp 60-company-brain.cnf /etc/mysql/mariadb.conf.d/
systemctl restart mariadb
ss -tlnp | grep 3306          # expect 127.0.0.1:3306 and 10.0.3.103:3306

# 2. Database and account (MariaDB root password is asked interactively)
read -rs APP_PW               # paste a generated password, e.g. from: openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 32
[[ "$APP_PW" =~ ^[A-Za-z0-9]{24,}$ ]] || { echo "Use letters and digits only (24+)."; unset APP_PW; }
[[ -n "$APP_PW" ]] && sed "s/__APP_PASSWORD__/$APP_PW/" create-app-user.sql | mariadb -u root -p
unset APP_PW
rm create-app-user.sql
```

The password must contain only letters and digits, at least 24 characters. `sed` and the SQL string would break or silently change a password that contains characters such as `&`, `/`, `\` or `'`. The check stops before anything is sent to MariaDB, so an invalid or empty password never creates the account. If you generate the password in a password manager, set its generator to letters and digits only (no symbols).

Store the application password in a password manager only. It is never written to the repository, notes or issue comments. On the API container it is passed to the backend as `DB_PASSWORD` (see #24).

## Verification

From the API container (`10.0.3.102`):

```bash
mariadb -h 10.0.3.103 -u company_brain_app -p company_brain -e "SELECT CURRENT_USER(); SHOW GRANTS;"
```

Expected: `company_brain_app@10.0.3.102` and the grants listed above. The same command from the proxy container fails with error 1130. From outside the school network, port 3306 is not reachable.

## Web server from the template

The school template also runs Apache with phpMyAdmin on port 80, which the school forwards to `vamk.net:33003`. The project does not use it: the API connects to MariaDB directly, and admin work happens over SSH. It is switched off so that no database login page is reachable from the internet over plain HTTP.

```bash
systemctl disable --now apache2 apache-htcacheclean   # MariaDB stays running
rm /var/www/html/index.php                            # template welcome page
```

`apache-htcacheclean` only cleans Apache's cache and is useless without Apache. The packages (`apache2`, `php8.4`, `phpmyadmin`) are still installed; only the services are off.

Check:

```bash
systemctl is-active apache2 mariadb        # inactive, active
ss -tlnp | grep -E ':(80|3306) '           # only 127.0.0.1:3306 and 10.0.3.103:3306
curl -sS -m 5 http://vamk.net:33003/       # from outside: connection refused
```

## Notes

- Verified on 2026-12-01: from the API container `CURRENT_USER()` returns `company_brain_app@10.0.3.102` and `SHOW GRANTS` lists exactly `SELECT, INSERT, UPDATE, CREATE ON company_brain.*` (plus the default `USAGE ON *.*`). The proxy container is rejected with error 1130.
- The MariaDB 11.8 command line client uses TLS by default. Without a password it rejects the server's self-signed certificate; with the password login it connects without extra flags. PyMySQL in the backend connects without TLS unless configured. Traffic stays on the internal network; whether to enable TLS is open for #24.
- Disabled on 2026-12-11: `apache2` and `apache-htcacheclean` are inactive and disabled, nothing listens on port 80, `vamk.net:33003` refuses connections. MariaDB stays active on `10.0.3.103:3306`, and `/health/db` through the proxy returns ok. The template's `info.php` was moved out of the web root on 2026-12-04 and `index.php` was deleted on 2026-12-11; only the `phpmyadmin` symlink is left in `/var/www/html`. Checked again after a reboot of cb-db on 2026-12-11: Apache stays inactive, MariaDB starts on its own, `vamk.net:33003` refuses connections, and `/health/db` returns ok.
- The MariaDB root password from the school's container template is unchanged. root can only log in from localhost, so it requires a shell on cb-db; phpMyAdmin, which exposed a login over the internet, is disabled.
