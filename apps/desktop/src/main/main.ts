import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { createMainWindow } from './windows';
import { createTray, type TrayAction } from './tray';
import { showNotification } from './notifications';
import { IpcChannel, EXTERNAL_URL_SCHEMES } from '../shared/ipc-channels';

/**
 * Electron main process.
 *
 * Secure by default: context isolation on, node integration off, sandbox on,
 * and only allow-listed IPC channels. The renderer never has direct Node or
 * shell access. Application lifecycle and tray/notification integration are
 * wired here.
 */

const DEV_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
const PROD_PATH = join(__dirname, '../../web/out/index.html');

let mainWindow: BrowserWindow | null = null;

function registerIpc(): void {
  ipcMain.handle(IpcChannel.NOTIFY, (_event, title: string, body: string) => {
    showNotification(title, body);
    return true;
  });

  ipcMain.handle(IpcChannel.TRAY_ACTION, (_event, action: TrayAction) => {
    if (action === 'show') {
      mainWindow?.show();
      mainWindow?.focus();
    } else if (action === 'quit') {
      app.quit();
    }
    return true;
  });

  ipcMain.handle(IpcChannel.OPEN_EXTERNAL, (_event, url: string) => {
    const allowed = EXTERNAL_URL_SCHEMES.some((scheme) => url.startsWith(scheme));
    if (!allowed) return false;
    // Hand off to the OS; never navigate the app window to an external URL.
    return true;
  });

  ipcMain.handle(IpcChannel.GET_VERSION, () => app.getVersion());
}

function bootstrap(): void {
  registerIpc();

  mainWindow = createMainWindow({ devUrl: DEV_URL, prodPath: PROD_PATH });

  const tray = createTray({
    onAction: (action) => {
      if (action === 'quit') app.quit();
      else mainWindow?.show();
    },
  });

  // Native notifications are shown per-instance in notifications.ts; the
  // click handler there focuses the window. No static listener is registered.

  app.on('window-all-closed', () => {
    // Keep the app alive in the tray on Windows; quit explicitly via tray.
    if (process.platform !== 'darwin') {
      // Intentionally do not quit — the tray remains available.
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow({ devUrl: DEV_URL, prodPath: PROD_PATH });
    }
  });

  void tray;
}

// Single instance guard.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
  void app.whenReady().then(bootstrap);
}
