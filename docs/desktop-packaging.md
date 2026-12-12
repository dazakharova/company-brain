# Desktop test packages

Company Brain 0.1.0 uses Electron 45.5.0 and pinned electron-builder 26.18.0.
The supported package targets are **macOS arm64, minimum macOS 13.0**, and
**Windows 11 x64**. Electron's bundled `Info.plist` requires macOS 13.0; the
packaging configuration explicitly preserves this minimum. This compatibility
floor is separate from the OS versions actually verified below.

These builds are for private project testing: macOS uses **ad-hoc signing** with
no paid Apple account and no notarization; Windows uses an **unsigned EXE** and
portable ZIP. They do not establish a publicly verified publisher identity.
Testers do not need development tools. See the
[installation instructions at the beginning of the main README](../README.md#install-the-desktop-app-for-testing).

## Repeatable builds

Build on macOS for the Mac package, and Windows x64 for the Windows package.
Only builders need Node.js **22.13+ (22.x) or 24+**, npm and internet access to
download dependencies, Electron and installer tools. Use `nvm use` in `client/`
if nvm is installed. On macOS, Apple's free Command Line Tools may be needed
(`xcode-select --install`); a paid Developer Program membership is unnecessary.

From a clean checkout, on macOS:

```sh
cd client
npm ci
npm run lint
npm test
npm run dist:mac
npm run test:package
```

On Windows 11 x64, in PowerShell:

```powershell
cd client
npm ci
npm run lint
npm test
npm run dist:win
npm run test:package
```

If PowerShell blocks `npm.ps1`, use `npm.cmd` for those commands. There is no
need to relax the machine's script execution policy.

Outputs are in **`client/dist/`**:

| Target | Distributable | Extracted app used by automated checks |
| --- | --- | --- |
| macOS arm64 | `Company-Brain-0.1.0-mac-arm64.dmg` and `.zip` | `mac-arm64/Company Brain.app` |
| Windows x64 | `Company-Brain-0.1.0-windows-x64.exe` and `.zip` | `win-unpacked/Company Brain.exe` |

Versions come from `client/package.json` and appear in the bundle metadata,
Windows executable/installer metadata and filenames.
When releasing another test build, update the version with `npm version patch
--no-git-tag-version` in `client/` before building. Keep both package manifests
and the lockfile in Git. `npm ci` uses the lockfile; repeatable commands do not
imply byte-identical archives, since signatures and archive timestamps can vary.
Build output is ignored by Git. Share the DMG/ZIP/installer, not individual files
from an extracted app. Neither command publishes a release or contacts Apple
for notarization. Windows signing is explicitly disabled even if signing
credentials happen to exist on a builder.

The Windows artifacts can also be cross-built on an Apple Silicon Mac with
`npm run dist:win`; the pinned builder downloads its installer tools. This is
not a Windows launch test. Prefer a native Windows build if host tooling fails.

## GitHub Actions packages

The [Client test packages workflow](../.github/workflows/client-packages.yml)
runs on relevant pull requests and pushes to `main`, and supports manual dispatch.
It builds macOS arm64 on `macos-15` and Windows x64 on `windows-2025`, checks
package contents, then launches each actual packaged app against a temporary
local HTTP fixture. Artifacts and screenshots are retained for seven days.
No signing secrets are needed. This workflow does not publish to a public release.

Download artifacts from a successful run under **Actions → Client test packages**.
Select the branch/commit agreed for the test session and download
**Company-Brain-macOS-arm64** or **Company-Brain-Windows-x64** under **Artifacts**.
GitHub access to the repository is required. Extract the artifact archive first
to get the DMG/installer/portable ZIP inside. The version is already in each
filename; testers use the build supplied by the team rather than entering a
version themselves. Artifacts exist only after this workflow has been pushed
and a run succeeds. When artifacts are absent or expired, rebuild or ask the team
to share the generated files from `client/dist/`. Installers are ignored by Git
and are not included when cloning the repository.
The `verification-host.json` file records the exact CI host OS and architecture.
The Windows hosted runner uses **Windows Server 2025**, which is useful for build
and application checks but **does not substitute for Windows 11 verification**.
No CI run is claimed until it has actually completed on the remote branch.

## Backend configuration

The packaged app connects to **`https://vamk.net:33001`** when opened normally
from Finder or the Start menu. It has no backend configuration screen and does
not read or write a saved API address. Files from the earlier settings-screen
build are ignored, so replacing that app requires no configuration cleanup.

For testing against another API, optionally set **`COMPANY_BRAIN_API_URL` in the
environment that launches the executable**. Quit all running instances first.
The override applies only to that process and is not saved. On macOS:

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

For the installed Windows app, use its executable's full path instead (shown in
the Start menu shortcut's Properties). Clear the override before launching the
default backend again. Addresses may include a reverse-proxy prefix, such as
`https://api.example.test/v1`. Only HTTP(S) URLs without embedded credentials,
query strings or fragments are accepted. Use HTTPS for hosted APIs; HTTP supports
local development. An invalid override prevents startup and must be corrected
or removed.

**Packaged apps do not load the repository `.env`.** They disable Electron's
`NODE_OPTIONS`/`NODE_EXTRA_CA_CERTS` environment support, while the application's
own `COMPANY_BRAIN_API_URL` remains available. Source launches (`npm start`)
continue reading only the public client settings from the root `.env`, with
shell values taking precedence and `http://127.0.0.1:8000` as the fallback.
Restart the app after changing its launch environment or development `.env`.

Chromium stores its cache/profile in these per-user directories:

| OS | Installed app profile |
| --- | --- |
| macOS | `~/Library/Application Support/Company Brain/` |
| Windows | `%APPDATA%\Company Brain\` |

The Windows ZIP uses the same user profile as the installed app. Uninstalling
preserves this cache; quit the app before removing its profile directory if desired.
Source launches use the separate `Company Brain Development` profile, and tests
use disposable profiles.

### HTTPS certificate trust

`deploy/proxy/company-brain.crt` is copied into each app's resources as
`certificates/company-brain.crt`. The main-process Node fetch transport uses an
Undici agent with this trust anchor **only for `https://vamk.net:33001`**.
Other origins use normal public certificate trust. Hostname, expiry and chain
validation remain enabled, and requests reject redirects. No certificate is
added to the OS trust store, no TLS validation is disabled, and the renderer
retains `connect-src 'none'` and its restricted preload bridge.

Only the **public** certificate is distributed. The private key remains on the
server. No Nginx/API/database changes are required for these packages. The current
certificate expires **2027-12-04**. When rotating it, follow the
[proxy renewal procedure](../deploy/proxy/README.md#new-certificate), verify the
new fingerprint independently, replace the repository's public certificate,
then rebuild and redistribute both clients. Old clients will reject a replacement
self-signed certificate. Using another private/self-signed API requires a separately
reviewed trust configuration; overriding its URL alone does not make it trusted.

## Package contents and checks

`electron-builder.yml` includes application `src/`, package metadata, production
dependencies and the explicit public certificate resource. The repository root
is outside the app directory. Server code, `.env`, database/sample data, private
keys, tests, screenshots and development dependencies are excluded. ASAR integrity
validation is enabled; Node-as-a-runtime mode, Node inspector arguments and Node
environment options are disabled. Renderer isolation and sandboxing remain enabled.
macOS keeps hardened runtime with the JIT and library-validation entitlements
needed for Electron with ad-hoc signatures.

After a build, `npm run test:package` inspects the actual ASAR archive and public
certificate, launches the bundled executable from outside the repository with
an isolated temporary profile, and tests startup configuration, customers,
agreements, customer/laptop tickets, PDF download/retry, laptop searches/details/owners,
Markdown guides and API outage/retry. Fixture
checks use the launch-time API override; `--deployed` removes that override and
uses the built-in HTTPS default. Both modes verify that the removed settings
screen/bridge are absent and legacy saved configuration is ignored after restart.
Its fixture records and automation tools are not included in the application.
Screenshots are saved in `client/test-results/packaged/`. The external test runner
enables a local Chromium debugging port only for its child process; normal app
startup does not enable one.

PDF checks click the actual agreement button, verify a valid downloaded PDF in an
isolated temporary directory, and attempt to open it in the system PDF viewer.
They may briefly open that viewer. Fixture checks also compare the exact bytes
and prove a failed download can be retried through the configured reverse-proxy
prefix. A host without a PDF association may show the app's recoverable viewer
error; add `--require-pdf-viewer` on a desktop test machine to require a successful
handoff. All client adapters, including `createAgreementsClient`, receive the same
API URL and certificate-aware fetch options in `window.cjs`.

After the app stops, temporary profile removal uses bounded asynchronous retries.
On Windows, a helper or external viewer may still hold a temporary file open.
If removal remains blocked by `EBUSY`, `EPERM` or `ENOTEMPTY`, the test logs the
retained directory for manual/runner cleanup without failing successful application
checks. Assertion failures and unexpected filesystem errors still fail the job.

Additional commands, from `client/`:

```sh
# Inspect an already-built Windows package on a Mac without launching it:
node scripts/inspect-package.cjs win32

# Read-only TLS and API checks in the actual Electron runtime:
npm run test:backend

# Test the built app's main workflows against the deployed HTTPS backend:
npm run test:package -- --deployed

# Also require the actual system viewer to accept the downloaded agreement:
npm run test:package -- --deployed --require-pdf-viewer

# Existing complete source UI/database integration suite (Docker required):
npm run test:integration
```

The deployed checks require reachable, healthy services and imported customers,
agreements, PDFs, tickets, laptops (including LT-1042 with tickets) and published
guides. They do not alter backend data. Local fixture checks
do not establish real-backend compatibility, so keep both results in the verification record.

## Verification record

Record the package version, exact OS/build, CPU architecture, date, method and
result here after testing. Test the transferred/downloaded package too: a build
launched locally does not exercise Finder quarantine/Gatekeeper or SmartScreen.

| Environment | Result for 0.1.0 |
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

Manual checklist for each target OS:

1. Install the transferred DMG/EXE (or extract the complete ZIP) on a machine
   without Node/npm/Docker or a source checkout. Record first-launch prompts.
2. Launch from Finder/Start menu and confirm only Customers, Devices and Support
   guides appear in the navigation. Record the version from the package filename.
3. With the default backend, search customers and open a customer record. Check
   its agreements/tickets, click **Open PDF** and confirm the system viewer displays
   the agreement. Search laptops, open details, check laptop tickets and follow
   the owning-customer link. Search/open a support guide and verify formatted
   content and navigation back to results.
4. If testing an alternate API, quit and launch with `COMPANY_BRAIN_API_URL`, then
   verify it is used. Quit, clear that variable and reopen to use the deployed default.
5. Test an unreachable API override, confirm error/retry rather than a blank window,
   then clear it. Uninstall and verify the removal instructions.

## Troubleshooting

- **macOS unidentified developer/not notarized:** use the per-app Open Anyway
  procedure in the main README. Ad-hoc signing cannot remove this warning.
- **Windows offers no Run anyway:** Smart App Control or administrator policy may
  require an approved machine or administrator assistance; do not disable system
  protections globally for the project.
- **Unable to load records:** check network access and backend availability; clear
  any unintended `COMPANY_BRAIN_API_URL` override. A wrong URL, expired/replaced certificate or untrusted private API
  must be fixed; the application does not bypass TLS errors.
- **Missing files after extracting a Windows ZIP:** extract the entire archive
  before running the EXE. Copying just the EXE is insufficient.
- **Build downloads fail:** builders need access to npm and GitHub release assets.
  Retry the same build command after restoring connectivity.
- **Build-tool dependency advisories:** the pinned stable electron-builder currently
  brings transitive development-only npm audit findings. Production dependencies
  are checked separately with `npm audit --omit=dev`; build tools are excluded from
  packages. Review upstream fixes when updating the pinned toolchain; do not use
  `npm audit fix --force` to silently downgrade the packager.

References: [electron-builder ad-hoc signing](https://www.electron.build/v26/docs/features/code-signing/code-signing-mac/),
[Node fetch custom dispatchers](https://nodejs.org/api/globals.html#custom-dispatcher),
[Apple's per-app exception](https://support.apple.com/en-us/102445),
[Windows signing options](https://learn.microsoft.com/windows/apps/package-and-deploy/code-signing-options).
