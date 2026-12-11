# Proxy LXC (Nginx, HTTPS)

Setup of the reverse proxy for issue #25. How the three containers fit together is described in [Deployment and operation](../../docs/deployment.md).

| | |
|---|---|
| Container | `harri-lamp-1`, internal IP `10.0.3.101`, SSH port 23001 |
| Public entry point | `https://vamk.net:33001` (Proxmox forwards it to port 80 of this container) |
| Web server | Nginx 1.26 (Debian 13 package) |
| Upstream | FastAPI on `http://10.0.3.102:8000` (see [`deploy/api/`](../api/README.md)) |
| Certificate | self-signed, `/etc/nginx/tls/company-brain.crt`, valid until 2027-12-04 |
| Private key | `/etc/nginx/tls/company-brain.key`, root only (folder 700, file 600), never leaves the container |

## Files

- `company-brain.conf`: Nginx site, copied to `/etc/nginx/sites-available/company-brain`.
- `company-brain.crt`: the public certificate, so clients can trust it. It is not secret. The private key is never in the repository.

## Design decisions

- **TLS on port 80.** Each container has exactly one public web port, and it maps to port 80 inside. There is no 443 forward, so Nginx speaks TLS on port 80. Plain HTTP on that port gets `400 Bad Request` (Nginx error 497).
- **No redirects.** Nginx never redirects to HTTPS. The Electron client uses `redirect: 'error'`, and a redirect would only reward cleartext requests.
- **No HSTS.** Browsers apply HSTS to the whole host `vamk.net` on every port. It would force HTTPS on the other containers and other groups' ports, which do not speak TLS.
- **TLS 1.2 and 1.3 only**, `server_tokens off`.
- **One public entry point.** Apache and MariaDB on this container are disabled. The API (`10.0.3.102:8000`) and the database (`10.0.3.103:3306`) are only reachable on the internal network.

### Certificate details

The certificate is its own issuer, so clients must trust it directly. Electron's TLS library (BoringSSL) accepts a trusted certificate only if it is marked as a CA (`CA:TRUE`); a self-signed certificate with `CA:FALSE` is rejected with `UNABLE_TO_VERIFY_LEAF_SIGNATURE` even when it is trusted. Being a CA would normally let the key sign certificates for any name. The certificate therefore limits that:

| Extension | Value | Effect |
|---|---|---|
| `subjectAltName` | `DNS:vamk.net` | the name clients check (the CN is ignored) |
| `basicConstraints` | `CA:TRUE, pathlen:0` | trusted as anchor; cannot create further CAs |
| `nameConstraints` | permitted `DNS:vamk.net`, all IPv4 and IPv6 excluded | anything else the key might sign is only valid for `vamk.net` and its subdomains |
| `extendedKeyUsage` | `serverAuth` | only for TLS servers |

IP addresses must be excluded explicitly: name constraints apply per name type, so a DNS-only constraint leaves IP addresses unrestricted.

## Setup steps (as root on the proxy LXC)

```bash
# 1. Free port 80 and RAM: the preinstalled Apache (incl. phpMyAdmin) and MariaDB are not used here
systemctl disable --now apache2 mariadb

# 2. Nginx
apt-get update
apt-get install -y nginx
rm /etc/nginx/sites-enabled/default

# 3. Certificate and private key, created on the container (the key is never copied)
install -d -m 700 -o root -g root /etc/nginx/tls
cd /etc/nginx/tls
(umask 077; openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -days 365 \
  -subj "/CN=vamk.net" \
  -addext "subjectAltName=DNS:vamk.net" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
  -addext "keyUsage=critical,digitalSignature,keyCertSign" \
  -addext "extendedKeyUsage=serverAuth" \
  -addext "nameConstraints=critical,permitted;DNS:vamk.net,excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0" \
  -keyout company-brain.key -out company-brain.crt)
chmod 644 company-brain.crt
stat -c '%U %a %n' /etc/nginx/tls/*      # key: root 600
openssl x509 -in company-brain.crt -noout -fingerprint -sha256

# 4. Site
cp company-brain.conf /etc/nginx/sites-available/company-brain
ln -s ../sites-available/company-brain /etc/nginx/sites-enabled/company-brain
nginx -t && systemctl reload nginx
```

Nginx reads the key as root in its master process before the workers switch to `www-data`, so the key can stay root-only.

### New certificate

After step 3 (for example when the certificate expires), load the new certificate on the proxy. Nginx reads the certificate and key only at start and reload, so until then it keeps serving the old one:

```bash
nginx -t && systemctl reload nginx
```

Then copy the new public certificate into the repository so clients can trust it, and update the fingerprint below:

```bash
scp <proxy>:/etc/nginx/tls/company-brain.crt deploy/proxy/company-brain.crt
```

Rebuild and redistribute both desktop packages with the new public certificate.
Clients trusting the old certificate fail until they use the new file/package.

## Client trust (Electron)

The client calls the API from the Electron main process with Node's `fetch`.
Its production transport loads this public certificate through a scoped Undici
agent only for `https://vamk.net:33001`; normal hostname, expiry and chain checks
remain enabled. This works from Finder and the Windows Start menu without changing
OS trust or setting `NODE_EXTRA_CA_CERTS`. Desktop packages bundle the public
certificate and default to the deployed address. See [desktop packaging](../../docs/desktop-packaging.md).

For a source launch, select the deployed address through the root `.env` or shell:

```bash
cd client
COMPANY_BRAIN_API_URL=https://vamk.net:33001 \
npm start
```

On Windows PowerShell, set `$env:COMPANY_BRAIN_API_URL = "https://vamk.net:33001"`
before `npm start`. Packaged apps use their built-in deployed default or an optional
`COMPANY_BRAIN_API_URL` launch-time override and disable `NODE_EXTRA_CA_CERTS` support.

Before trusting the file, compare its fingerprint with the one the server presents:

```bash
openssl x509 -in deploy/proxy/company-brain.crt -noout -fingerprint -sha256
openssl s_client -connect vamk.net:33001 -servername vamk.net </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
```

Current fingerprint (SHA-256):
`74:B7:FA:0E:CA:1B:25:BB:4A:46:CC:E1:20:E2:45:9C:73:9F:8D:EF:8D:48:E2:48:8F:B1:00:8D:E2:8F:B2:9E`

## Verification

```bash
C=deploy/proxy/company-brain.crt
curl --cacert $C https://vamk.net:33001/health                  # {"status":"ok"}
curl --cacert $C https://vamk.net:33001/health/db               # {"status":"ok","database":"ok"}
curl --cacert $C 'https://vamk.net:33001/customers?query=quay'  # West Quay Accounting
curl https://vamk.net:33001/health                              # fails: certificate not trusted (expected)
curl -i http://vamk.net:33001/health                            # 400 Bad Request, no redirect
```

## Notes

Verified on 2026-12-04:

- From outside: `/health`, `/health/db` and `/customers?query=quay` return 200 over HTTPS. Plain HTTP on 33001 returns 400 without a `Location` header. TLS 1.1 is refused. Without the certificate, curl and Electron reject the connection.
- Electron 45.5.0 (Node 24.22): the unchanged `client/src/main/customers.cjs` loads customers from `https://vamk.net:33001` with `NODE_EXTRA_CA_CERTS`, and fails with `DEPTH_ZERO_SELF_SIGNED_CERT` without it.
- After a reboot of the container Nginx starts on its own; Apache and MariaDB stay off. The container uses about 30 MiB of RAM.

Known limits:

- `/docs` (Swagger UI) and `/openapi.json` are public through the proxy, because Nginx forwards every path.
- The API has no authentication. Anyone who reaches `https://vamk.net:33001` can read the customer data. To be addressed with #26.
- Forwarded headers: Nginx sends `X-Forwarded-For` and `X-Forwarded-Proto`. The API service trusts them from `10.0.3.101` only (`--forwarded-allow-ips`, PR #41), so its logs show the client address and FastAPI's trailing-slash redirect points to `https://vamk.net:33001/…`. Verified on 2026-12-04; a request with a fake `X-Forwarded-For` sent directly from another container keeps its own address.
- No firewall rules; firewall changes in the school environment need the teacher's approval.
