# Desktop icon

`icon.svg` is the editable vector source; `icon.png` is its transparent 1024×1024
export for macOS and Windows icons.
electron-builder converts it to the native formats for the app, installer and
shortcuts during the existing `dist:mac` / `dist:win` commands.

The selected connected-hub design links one rust node to four supporting nodes:
a shared source connecting company information. Its colours come directly from
`src/renderer/design-system/tokens.css`:

| Part | UI token | Current colour |
| --- | --- | --- |
| Background | `--cb-color-rail` | `#152b3c` |
| Central hub and subtle halo | `--cb-color-primary` | `#b54723` |
| Light nodes | `--cb-color-surface` | `#ffffff` |
| Other supporting nodes | `--cb-color-control-border`, `--cb-color-muted` | `#7d8b9b`, `#566577` |
| Connections | `--cb-color-rail-text` | `#c3cfda` |

From `client/`, run `npm run icon:render` to regenerate the PNG after editing the
SVG or UI tokens. The exporter uses the existing Electron development dependency,
reads the actual CSS tokens and checks rendered colour samples and transparency.
It requires a graphical desktop session, but adds no runtime dependency. The PNG
is committed so normal package builds do not need to regenerate it.

The connected-hub concept originated in ImageGen and was reproduced in SVG for
precise geometry and UI colours. The area outside the rounded-square tile is
transparent.
