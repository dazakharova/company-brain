# Company Brain desktop client

Electron client built with HTML, CSS, and JavaScript. The Customers screen lists
organisation names, customer IDs, support emails, and sites using fictional mock
data. Search by full or partial organisation name or customer ID, ignoring case.
Loading, no-results, and error/retry states are included.

## Setup

Requires Node.js **22.13+ (22.x) or 24+**, npm, and a graphical desktop session.
Internet access is needed to install dependencies and download Electron.
No backend, AWS credentials, or `.env` file is required.

From the repository root:

```sh
cd client
npm ci
npm start
```

If using nvm, run `nvm install` and `nvm use` in `client/` first.

## Commands

Run from `client/`:

| Command | Purpose |
| --- | --- |
| `npm start` | Launch the app. |
| `npm run dev` | Launch with Developer Tools. |
| `npm run lint` | Check JavaScript with ESLint. |
| `npm run lint:fix` | Apply automatic lint fixes. |
| `npm test` | Test mock data, search, errors, and cancellation. |
| `npm run test:ui` | Test interactions in a hidden Electron window; requires a desktop session. |

Add `-- --screenshots` to `npm run test:ui` to save desktop and compact previews
in `test-results/customers/` (ignored by Git).

## GitHub Actions

The [client workflow](../.github/workflows/client-checks.yml) runs only for pull
requests targeting `main` that change `client/**`, including updates to those PRs.
Server-only PRs and direct pushes to `main` do not trigger it.

It runs lint, JavaScript tests, and unattended Electron UI checks as separate jobs
on Ubuntu, using Node.js from `.nvmrc` and `npm ci`. Electron uses Xvfb with
`--no-sandbox` for CI testing. View results and failure logs in the PR's **Checks** tab.

## Client structure

```text
client/
├── .nvmrc                   # Node.js version for nvm
├── eslint.config.cjs        # JavaScript lint configuration
├── package.json
├── package-lock.json
├── tests/                   # Service and Electron UI checks
└── src/
    ├── main/main.cjs        # Electron lifecycle and native window
    ├── preload/preload.cjs  # Isolated bridge to the renderer
    └── renderer/
        ├── index.html      # Shared shell and content security policy
        ├── app.js          # Mounts the Customers screen and selects its service
        ├── styles.css
        ├── screens/customers.js
        └── services/customers.js
```

The main process and preload use CommonJS (`.cjs`); the renderer uses browser ES
modules. Add screens under `screens/` and mount them in `app.js` using the shared
`#screen` container. Call the current screen's cleanup function before navigating
away to cancel requests and remove listeners.

## Development

- Reload renderer changes with **Cmd+R** / **Ctrl+R**. Restart after main/preload changes.
- Dependencies are pinned. When updating them, include both `package.json` and
  `package-lock.json` in the change.
- For a blank page, run `npm run dev` and check the console. For a missing Electron
  binary, check the network connection and rerun `npm ci`.

The customer service exposes `list({ query, signal })`, returning a promise of
records with `customer_id`, `organisation_name`, `support_email`, and `site`.
Replace the mock service passed from `src/renderer/app.js` when the API is ready.

## Security

- Context isolation and renderer sandboxing are enabled; renderer Node.js access
  is disabled.
- The preload exposes only `window.desktop.electronVersion`. Add native features
  through narrowly scoped preload methods and validated IPC handlers; never
  expose raw Electron or Node.js APIs.
- The content security policy in `src/renderer/index.html` restricts scripts and
  styles to local files and blocks inline scripts/styles. Keep these in external files.
- Network requests are blocked by `connect-src 'none'`. When adding HTTP API
  integration, explicitly allow only the agreed backend origin.
- Page navigation and popup windows are blocked by the main process.
