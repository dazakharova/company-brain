# Company Brain desktop client

Electron app built with HTML, CSS, and JavaScript. It reads customers, laptops,
agreements, tickets, and support guides from FastAPI. Customer and laptop records
link to their related records; PDF agreements open in the system viewer. Guide
search supports current and historical revisions.

## Develop the client

Follow [development setup](../docs/development.md) to start the API/database,
import sample data, and configure the API URL. Requires Node.js 22.13+ (22.x) or
24+, npm, and a graphical desktop session. From the repository root:

```sh
cd client
npm ci
npm start
```

If using nvm, run `nvm install` and `nvm use` in `client/` first. Use `npm run dev`
for Developer Tools; reload renderer changes with **Cmd+R / Ctrl+R** and restart
after main/preload changes.

| Task | Guide |
| --- | --- |
| Install a test build | [Installation](../README.md#install-the-desktop-app-for-testing) |
| Configure source launches | [Development settings](../docs/development.md#local-configuration) |
| Run lint, unit, UI, or integration checks | [Testing](../docs/testing.md) |
| Build and verify installers | [Desktop packaging](../docs/desktop-packaging.md) |
| Regenerate the icon | [Desktop icon](packaging/README.md) |

## Architecture

| Location | Responsibility |
| --- | --- |
| `src/main/main.cjs`, `window.cjs` | Electron lifecycle and shared window setup |
| `src/main/backend.cjs`, `environment.cjs` | API transport, certificate trust, and public development settings |
| Other `src/main/*.cjs` modules | Domain HTTP adapters, response validation, restricted IPC, PDF handling, and external links |
| `src/preload/preload.cjs` | Explicit bridge exposed as `window.desktop` |
| `src/renderer/app.js` | Routing, navigation history, and retained list searches |
| `src/renderer/screens/` | Customer, laptop, ticket, and guide screens; shared record/section rendering |
| `src/renderer/services/` | Cancellable adapters for the preload bridge |
| `src/renderer/design-system/` | Shared tokens and components |
| `tests/` | Unit, HTTP, Electron UI, and packaged-app checks |

The main process and preload use CommonJS (`.cjs`); the renderer uses browser ES
modules. Add screens under `screens/` and mount them in `app.js` through `#screen`.
Call a screen's cleanup function when navigating away to cancel requests and
remove listeners. Ignore late responses after cancellation.

Services distinguish missing records (`null` for HTTP 404), successful empty
lists, and failures. Render failures with retry; never turn a failed request into
an empty result. Related agreements and tickets load independently so a section
failure preserves the parent record. API contracts live in the
[API references](../docs/README.md#api-reference).

## Security boundaries

- Context isolation and renderer sandboxing are enabled; renderer Node.js access
  is disabled. Keep scripts and styles in local external files under the CSP.
- Renderer networking is blocked by `connect-src 'none'`. HTTP runs in the main
  process with configured API destinations, redirect rejection, response
  validation, and timeouts.
- The preload exposes domain operations and cancellation for customers, laptops,
  agreements/PDFs, tickets, and guides. Main-process handlers validate arguments
  and accept requests only from the window's main frame. Raw IPC and Node APIs
  remain private. Page navigation and popups are blocked.
- PDF requests accept an agreement ID. The main process checks the content type,
  `%PDF-` signature, and 20 MB limit, then writes a sanitized, collision-resistant
  filename into a private temporary directory (directory mode 0700, file 0600).
  `shell.openPath` hands the PDF to the system viewer; the renderer receives only
  the result. Temporary files are cleaned up when the app quits.
- Guide Markdown uses pinned Marked and DOMPurify with a formatting allowlist.
  Relative guide links resolve through the API; only validated HTTP(S)/mailto
  links reach the system opener.
- The bundled public certificate is trusted only for `https://vamk.net:33001`;
  hostname, expiry, and chain validation remain enabled. See
  [packaged configuration and trust](../docs/desktop-packaging.md#https-certificate-trust).
