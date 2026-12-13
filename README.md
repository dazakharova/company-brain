# Company Brain

Company Brain is a desktop app for IT support staff to find customers, laptops,
support tickets, PDF agreements, and company guides in one place. It connects to
a FastAPI backend backed by MariaDB and includes fictional demo data.

## Install the desktop app for testing

Private test builds target **Apple Silicon Macs running macOS 13+**
and **Windows 11 x64**. You need internet access to the deployed backend;
Node.js, Docker, and a source checkout are unnecessary for installation.
See the [verification record](docs/verification-records.md#desktop-packages) for
the platforms actually tested.

### Get a test build

Ask the project team for the build and version to test. They can share the
DMG/EXE directly or point you to a successful GitHub Actions run:

1. Open this repository's **Actions → Client test packages**.
2. Select the successful run for the branch/commit agreed with the team.
3. Download **Company-Brain-macOS-arm64** or **Company-Brain-Windows-x64**
   under **Artifacts**. Sign in with an account that can access the repository.
4. Extract the artifact ZIP to find the installer and an alternative app ZIP.

Artifacts expire after seven days. If none are available, ask the team for a
build. Developers can follow the [package build guide](docs/desktop-packaging.md).
Installers are generated files and are not included in a Git clone.

The current project version is **0.1.0**, declared in
[`client/package.json`](client/package.json). The installation steps below use
its exact filenames. Download and extract the build before running the commands.

### macOS — Apple Silicon

1. Open `Company-Brain-0.1.0-mac-arm64.dmg`.
2. Drag **Company Brain** into **Applications**, eject the disk image, then
   open the app from Applications or Finder.
3. The test build is ad-hoc signed and not notarized. If macOS blocks it, try
   opening it once, then use **System Settings → Privacy & Security → Open
   Anyway** and authenticate if requested. Approve only the team's build.

To open the DMG from Terminal, run this from the folder containing it:

```sh
open ./Company-Brain-0.1.0-mac-arm64.dmg
```

Alternatively, extract the app ZIP and move **Company Brain.app** into
Applications. No Rosetta is needed. See
[Apple's opening instructions](https://support.apple.com/en-us/102445).

### Windows 11 — x64

1. Run `Company-Brain-0.1.0-windows-x64.exe`.
2. The installer is unsigned. If SmartScreen shows **Windows protected your
   PC**, choose **More info → Run anyway** if available and you recognize
   the team's build.
3. Install for your current user, then launch **Company Brain** from the
   Start menu or desktop shortcut. Administrator access is normally unnecessary.

To start the installer from PowerShell, run this from the folder containing it:

```powershell
Start-Process .\Company-Brain-0.1.0-windows-x64.exe
```

Alternatively, extract the **entire** app ZIP to a writable folder and run
**Company Brain.exe** there. Keep its supporting files together.

Managed computers or Smart App Control may block the build without offering an
exception. Use an approved test computer or ask its administrator. Use the per-app
exceptions above; keep system protections enabled. Windows on ARM is outside the
package's verification scope.

### Connect and start using the app

The installed app connects to **`https://vamk.net:33001`** automatically and
includes the required public certificate. No configuration or certificate
installation is needed.

- **Customers:** search organisations or customer IDs; open a customer to view
  its laptops, agreements, and tickets. **Open PDF** uses your system PDF viewer.
- **Devices:** search by device ID; open a laptop for its details, owner, and
  ticket history. Open a ticket to read its description and resolution.
- **Support guides:** search guide titles and content. Use **Effective on (UTC)**
  to look up guidance for a past date; drafts are excluded.

If records do not load, check your internet connection and ask the team whether
the backend is available. Additional troubleshooting and optional API overrides
are in the [desktop packaging guide](docs/desktop-packaging.md#backend-configuration).

### Uninstall

Move the app from Applications to Trash on macOS, or use **Settings → Apps →
Installed apps → Company Brain → Uninstall** on Windows. The app's cache remains
in your user profile; see [profile locations](docs/desktop-packaging.md#profile-locations)
if you want to remove it too.

## Develop and operate Company Brain

- [Development setup](docs/development.md): prerequisites, local services,
  settings, and troubleshooting.
- [Testing](docs/testing.md): checks to run and the environments they use.
- [Deployment and operation](docs/deployment.md): server architecture,
  updates, backups, and known limitations.
- [Documentation index](docs/README.md): API, database, import, and client guides.
