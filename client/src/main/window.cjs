const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const { createAgreementsClient, createPdfOpener, registerAgreementsIPC } = require('./agreements.cjs');
const { createCustomersClient, registerCustomersIPC } = require('./customers.cjs');
const { createLaptopsClient, registerLaptopsIPC } = require('./laptops.cjs');
const { createTicketsClient, registerTicketsIPC } = require('./tickets.cjs');
const { loadClientEnvironment } = require('./environment.cjs');
const { createGuidesClient, registerGuidesIPC } = require('./guides.cjs');
const { registerExternalLinksIPC } = require('./external-links.cjs');
const { backendApiUrl, createBackendTransport } = require('./backend.cjs');

// One private temp folder for agreement PDFs per app session, removed on quit.
const pdfOpener = createPdfOpener({ openPath: (file) => shell.openPath(file) });

async function createWindow({ show = true } = {}) {
  if (!app.isPackaged) { loadClientEnvironment(); }
  const baseUrl = backendApiUrl({ isPackaged: app.isPackaged });
  const transport = createBackendTransport({
    certificateFile: app.isPackaged
      ? path.join(process.resourcesPath, 'certificates/company-brain.crt')
      : path.join(__dirname, '../../../deploy/proxy/company-brain.crt'),
  });
  const options = { baseUrl, fetchImpl: transport.fetchImpl };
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
  registerCustomersIPC(window.webContents, createCustomersClient(options));
  registerLaptopsIPC(window.webContents, createLaptopsClient(options));
  registerTicketsIPC(window.webContents, createTicketsClient(options));
  registerAgreementsIPC(window.webContents, createAgreementsClient(options), pdfOpener);
  registerGuidesIPC(window.webContents, createGuidesClient(options));
  // The window owns this transport; IPC adapters cancel requests on destruction.
  window.once('closed', () => { transport.close().catch(console.error); });
  registerExternalLinksIPC(window.webContents, (url) => shell.openExternal(url));

  await window.loadFile(path.join(__dirname, '../renderer/index.html'));

  if (!app.isPackaged && process.argv.includes('--dev')) {
    window.webContents.openDevTools();
  }
  return window;
}

module.exports = { createWindow, pdfOpener };
