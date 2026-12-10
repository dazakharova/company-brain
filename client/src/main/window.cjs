const { BrowserWindow, shell } = require('electron');
const path = require('node:path');
const { createCustomersClient, registerCustomersIPC } = require('./customers.cjs');
const { createLaptopsClient, registerLaptopsIPC } = require('./laptops.cjs');
const { loadClientEnvironment } = require('./environment.cjs');
const { registerGuidesIPC } = require('./guides.cjs');
const { registerExternalLinksIPC } = require('./external-links.cjs');

async function createWindow({ show = true } = {}) {
  loadClientEnvironment();
  const client = createCustomersClient();
  const laptopClient = createLaptopsClient();
  const window = new BrowserWindow({
    title: 'Company Brain',
    width: 1120,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#fff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Keep this window on the local application and reject popup windows.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  if (show) {
    window.once('ready-to-show', () => window.show());
  }
  registerCustomersIPC(window.webContents, client);
  registerLaptopsIPC(window.webContents, laptopClient);
  registerGuidesIPC(window.webContents);
  registerExternalLinksIPC(window.webContents, (url) => shell.openExternal(url));

  await window.loadFile(path.join(__dirname, '../renderer/index.html'));

  if (process.argv.includes('--dev')) {
    window.webContents.openDevTools();
  }
  return window;
}

module.exports = { createWindow };
