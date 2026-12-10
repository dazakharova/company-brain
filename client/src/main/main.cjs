const { app, BrowserWindow } = require('electron');
const { createWindow, pdfOpener } = require('./window.cjs');

function handleStartupError(error) {
  console.error('Could not start the Company Brain client:', error);
  app.exit(1);
}

app.whenReady().then(() => {
  app.setName('Company Brain');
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
