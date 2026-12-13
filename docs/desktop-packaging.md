# Desktop packaging

Build private test packages for **macOS 13+ on Apple Silicon (arm64)** and
**Windows 11 x64**. macOS builds are ad-hoc signed without notarization; Windows
installers are unsigned. Testers use the [installation guide](../README.md#install-the-desktop-app-for-testing).

## Build packages

Builders need Node.js 22.13+ (22.x) or 24+, npm, and internet access. On macOS,
install Apple's free Command Line Tools if needed (`xcode-select --install`).
No paid signing account or certificate is needed. From the repository root:

```sh
cd client
npm ci
npm run lint
npm test
npm run dist:mac
npm run test:package
```

On Windows 11 x64, use `npm run dist:win` in place of `dist:mac`. If PowerShell
blocks `npm.ps1`, use `npm.cmd`. The Mac target requires macOS. Windows packages
can also be cross-built on Apple Silicon with `dist:win`, but still need testing
on Windows; prefer a native Windows build if host tooling fails.

| Target | Outputs in `client/dist/` | App used by automated checks |
| --- | --- | --- |
| macOS arm64 | `Company-Brain-<version>-mac-arm64.dmg` and `.zip` | `mac-arm64/Company Brain.app` |
| Windows x64 | `Company-Brain-<version>-windows-x64.exe` and `.zip` | `win-unpacked/Company Brain.exe` |

Versions come from `client/package.json`. Before a new test build, run
`npm version patch --no-git-tag-version` in `client/` and commit `package.json`
and `package-lock.json`. `npm ci` uses the lockfile; signatures and timestamps can still make
archives differ between builds. Build output is ignored by Git. Share the
installer or complete app ZIP. Build commands do not publish releases or notarize
apps; Windows signing is explicitly disabled.

### GitHub Actions packages

The [Client test packages workflow](../.github/workflows/client-packages.yml)
builds on `macos-15` and `windows-2025`, inspects the package contents, and launches
each app against local HTTP fixtures. Packages, screenshots, and a
`verification-host.json` recording the exact host are retained for seven days.
See [testing](testing.md#continuous-integration) for triggers and the
[download steps](../README.md#get-a-test-build) for retrieving artifacts.

Windows Server 2025 runner checks do not establish Windows 11 compatibility.
Record native Windows 11 and transferred-installer checks separately.

## Backend configuration

Installed apps default to **`https://vamk.net:33001`**. They have no API settings
screen, ignore legacy saved API addresses, and do not read the repository `.env`.
For source launches, see [development settings](development.md#local-configuration).

To test another API, quit all instances and set `COMPANY_BRAIN_API_URL` in the
executable's launch environment. The override lasts for that process only.
On macOS:

```sh
COMPANY_BRAIN_API_URL=http://127.0.0.1:8000 \
  "/Applications/Company Brain.app/Contents/MacOS/Company Brain"
```

On Windows PowerShell, from the extracted portable ZIP's folder:

```powershell
$env:COMPANY_BRAIN_API_URL = "http://127.0.0.1:8000"
& ".\Company Brain.exe"
Remove-Item Env:COMPANY_BRAIN_API_URL
```

For an installed Windows app, use its executable's full path from the Start menu
shortcut's Properties. Clear the override before launching the default again.
HTTP(S) URLs may include a proxy prefix, but no credentials, query, or fragment.
An invalid override prevents startup. Use HTTPS for hosted APIs.

### Profile locations

| OS | Installed app cache/profile |
| --- | --- |
| macOS | `~/Library/Application Support/Company Brain/` |
| Windows | `%APPDATA%\Company Brain\` |

The Windows ZIP and installer share a profile. Uninstalling preserves the cache;
quit the app before removing its profile directory. Source launches use a
separate **Company Brain Development** profile; tests use disposable profiles.

### HTTPS certificate trust

The package includes `deploy/proxy/company-brain.crt` as
`certificates/company-brain.crt`. The main-process fetch transport trusts it only
for `https://vamk.net:33001`; other origins use normal public trust. Hostname,
expiry, and chain validation remain enabled, and redirects are rejected. The
public certificate is bundled; its private key stays on the server.

No OS trust installation or `NODE_EXTRA_CA_CERTS` is required. Packaged apps disable
Electron's Node environment options, including `NODE_OPTIONS` and
`NODE_EXTRA_CA_CERTS`; the app's own API URL override remains available.

The certificate expires **2027-12-04**. Follow the [proxy renewal procedure](../deploy/proxy/README.md#new-certificate),
verify the new fingerprint, replace the public certificate, then rebuild and
redistribute both packages. Old packages reject the replacement certificate.
An alternate self-signed API needs its own reviewed trust configuration; changing
the URL alone does not establish trust.

## Package checks

`electron-builder.yml` includes app source, package metadata, production
dependencies, and the public certificate. Server code, `.env`, private keys,
sample data, tests, and development dependencies are excluded. ASAR integrity is
enabled; Node runtime mode, inspector arguments, and Node environment options are
disabled. Renderer isolation/sandboxing and macOS hardened runtime remain enabled.

After building, run these from `client/`:

| Command | Check |
| --- | --- |
| `npm run test:package` | Inspect ASAR/resources and launch the app against disposable local HTTP fixtures |
| `npm run test:package -- --deployed` | Read-only workflows against the built-in HTTPS backend |
| `npm run test:package -- --deployed --require-pdf-viewer` | Also require the system viewer to accept the agreement PDF |
| `node scripts/inspect-package.cjs win32` | Inspect a cross-built Windows package on a Mac without launching it |

Checks cover startup configuration, customer/laptop records, agreements and
tickets, PDF download/retry, guides, and API error/retry. They launch outside the
checkout with a temporary profile; screenshots go to `client/test-results/packaged/`.
Only the test child gets a local debugging port. Fixture checks do not establish
compatibility with the deployed backend, so record both results.

PDF checks may open the system viewer. Without `--require-pdf-viewer`, a machine
without a PDF association may show the recoverable viewer error. Windows may
retain a temporary directory if a helper/viewer holds a file open: bounded cleanup
retries log the path without failing otherwise successful checks. Assertions and
unexpected filesystem errors still fail the test.

Deployed checks require healthy services and the imported sample customers,
agreements, PDFs, tickets, laptops, and published guides, including LT-1042's
linked tickets. They do not change backend data.

### Manual verification

For each target OS, record the package version, exact OS/build, CPU architecture,
date, method, and result in [verification records](verification-records.md#desktop-packages).
A locally launched build does not exercise downloaded-file Gatekeeper/SmartScreen
prompts. The macOS 13 minimum is a declared runtime requirement, not a test result.

1. Install the transferred DMG/EXE or complete ZIP on a machine without development
   tools or a source checkout. Record first-launch prompts.
2. Launch from Finder/Start menu. Search/open customers, inspect agreements and
   tickets, and open a PDF in the system viewer.
3. Search/open laptops, follow owner and ticket links, then search/read a guide
   and return to the results.
4. Test an alternate API override and an unreachable API. Confirm retry works,
   then quit, clear the override, and reopen to use the default backend.
5. Uninstall and verify the removal instructions.

## Troubleshooting

| Problem | Action |
| --- | --- |
| macOS unidentified developer / Windows blocked installer | Follow the [installation guidance](../README.md#install-the-desktop-app-for-testing); managed policies may require an approved machine |
| Unable to load records | Check connectivity, backend health, and unintended API overrides; fix expired/replaced or untrusted certificates |
| Missing files in Windows ZIP | Extract the whole archive before launching the EXE |
| Build downloads fail | Restore access to npm and GitHub release assets, then retry |
| Build-tool dependency advisories | Check `npm audit --omit=dev` separately; review upstream toolchain fixes before upgrading dependencies |

References: [electron-builder ad-hoc signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/),
[Node fetch dispatchers](https://nodejs.org/api/globals.html#custom-dispatcher),
[Windows signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options).
