const { app, BrowserWindow, dialog } = require('electron');
const { createWindow, pdfOpener } = require('./window.cjs');

function handleStartupError(error) {
  console.error('Could not start the Company Brain client:', error);
  dialog.showErrorBox('Company Brain could not start', 'Check COMPANY_BRAIN_API_URL if you set it, or reinstall the application. If the problem continues, contact the project team.');
  app.exit(1);
}

app.setName('Company Brain');
// Keep development cache separate from the installed app's profile.
if (!app.isPackaged) {
  app.setPath('userData', require('node:path').join(app.getPath('appData'), 'Company Brain Development'));
}

app.whenReady().then(() => {
  createWindow().catch(handleStartupError);

  // macOS keeps the application running after its last window closes.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch(handleStartupError);
    }
  });
}).catch(handleStartupError);

// Remove downloaded agreement PDFs; the viewer may keep its own open copy.
app.on('will-quit', () => pdfOpener.cleanup());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
