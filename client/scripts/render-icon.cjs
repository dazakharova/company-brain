const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const cache = path.join(root, '.cache/icon-renderer');
mkdirSync(cache, { recursive: true });
app.setPath('userData', cache);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-color-profile', 'srgb');

app.whenReady().then(async () => {
  const css = readFileSync(path.join(root, 'src/renderer/design-system/tokens.css'), 'utf8');
  const tokens = new Map([...css.matchAll(/(--cb-color-[a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)]
    .map(([, name, value]) => [name, value]));
  const svg = readFileSync(path.join(root, 'packaging/icon.svg'), 'utf8')
    .replace(/var\((--cb-color-[a-z-]+),\s*#[0-9a-f]{6}\)/gi, (_match, name) => {
      if (!tokens.has(name)) { throw new Error(`Missing icon colour token: ${name}`); }
      return tokens.get(name);
    });
  const window = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await window.loadURL('data:text/html,<html><body></body></html>');
  // Rasterise the vector in Electron's existing browser engine. Canvas exports
  // exactly 1024px regardless of the builder's Retina/display scaling.
  const result = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(svg)});
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 1024, 1024);
    const samples = [[100, 500], [503, 428], [269, 358], [743, 401], [338, 635], [650, 411], [0, 0]]
      .map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
    return { png: canvas.toDataURL('image/png').split(',')[1], samples };
  })()`);
  const expected = ['--cb-color-rail', '--cb-color-primary', '--cb-color-surface', '--cb-color-control-border', '--cb-color-muted', '--cb-color-rail-text']
    .map((name) => [...tokens.get(name).slice(1).match(/../g).map((part) => parseInt(part, 16)), 255]);
  expected.push([0, 0, 0, 0]);
  if (JSON.stringify(result.samples) !== JSON.stringify(expected)) {
    throw new Error('Rendered icon colours or transparency do not match the UI tokens.');
  }
  writeFileSync(path.join(root, 'packaging/icon.png'), Buffer.from(result.png, 'base64'));
  console.log('Rendered packaging/icon.png: exact UI palette and transparent outer margin verified.');
  window.destroy();
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
