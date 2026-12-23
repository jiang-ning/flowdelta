'use strict';

const { app, BrowserWindow, dialog, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');

if (require('electron-squirrel-startup')) {
  app.quit();
  return;
}

function loadWindowState(statePath) {
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const { x, y, width, height } = state?.bounds ?? {};
    if (![x, y, width, height].every(Number.isSafeInteger)
      || width <= 0 || height <= 0 || typeof state.maximized !== 'boolean') {
      throw new Error('Invalid window state');
    }
    return { bounds: { x, y, width, height }, maximized: state.maximized };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not restore window state:', error);
    }
    return null;
  }
}

function hasVisibleTitleBar({ x, y, width, height }) {
  return screen.getAllDisplays().some(({ workArea }) => {
    const visibleWidth = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
    return visibleWidth >= Math.min(width, 64)
      && y >= workArea.y && y + Math.min(height, 32) <= workArea.y + workArea.height;
  });
}

function createWindow() {
  const statePath = path.join(app.getPath('userData'), 'window-state.json');
  const state = loadWindowState(statePath);
  const bounds = state?.bounds;
  let maximized = state?.maximized ?? false;
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    ...(bounds && hasVisibleTitleBar(bounds) ? bounds : {}),
    show: !maximized,
    title: 'FlowDelta',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.on('maximize', () => { maximized = true; });
  win.on('unmaximize', () => {
    if (!win.isMinimized()) {
      maximized = false;
    }
  });
  win.on('close', () => {
    try {
      fs.writeFileSync(statePath, JSON.stringify({
        bounds: win.getNormalBounds(),
        maximized: win.isMinimized() ? maximized : win.isMaximized()
      }));
    } catch (error) {
      console.error('Could not save window state:', error);
    }
  });
  if (maximized) {
    win.maximize();
  }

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
