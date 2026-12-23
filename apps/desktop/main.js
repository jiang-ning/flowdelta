'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('path');

if (require('electron-squirrel-startup')) {
  app.quit();
  return;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'FlowDelta',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Never navigate away from the app (e.g. a file dropped outside a drop zone).
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) {
      shell.openExternal(url).catch((error) => console.error('Could not open link:', error));
    }
    return { action: 'deny' };
  });

  win.loadFile(path.join(__dirname, 'index.html')).catch((error) => {
    dialog.showErrorBox('FlowDelta could not start', error.message);
    app.exit(1);
  });
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('io.github.jiang-ning.flowdelta');
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
