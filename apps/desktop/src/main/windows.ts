import { BrowserWindow, shell } from 'electron';
import { join } from 'node:path';
import { EXTERNAL_URL_SCHEMES } from '../shared/ipc-channels';

/**
 * Browser window management.
 *
 * The renderer loads the Next.js application. In development it loads the dev
 * server; in production it loads the built output. No insecure navigation is
 * allowed: external links are validated against an allow-list of schemes and
 * handed to the OS, never loaded into the app window.
 */
export interface WindowOptions {
  readonly devUrl: string;
  readonly prodPath: string;
}

export function createMainWindow(options: WindowOptions): BrowserWindow {
  const isDev = process.argv.includes('--dev');

  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  window.once('ready-to-show', () => window.show());

  if (isDev) {
    void window.loadURL(options.devUrl);
    window.webContents.openDevTools({ mode: 'detach' });
  } else {
    void window.loadFile(options.prodPath);
  }

  // Block navigation to anything other than the app origin; open approved
  // external URLs in the system browser instead.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL_URL_SCHEMES.some((scheme) => url.startsWith(scheme))) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(options.devUrl) : url.startsWith('file:');
    if (!allowed) {
      event.preventDefault();
      if (EXTERNAL_URL_SCHEMES.some((scheme) => url.startsWith(scheme))) {
        void shell.openExternal(url);
      }
    }
  });

  return window;
}
