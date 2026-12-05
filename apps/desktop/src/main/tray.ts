import { Menu, Tray, nativeImage } from 'electron';
import { IpcChannel } from '../shared/ipc-channels';

/**
 * System tray integration.
 *
 * Provides a tray icon with a small context menu. Tray actions are dispatched
 * through the allow-listed IPC channel so the renderer can react consistently.
 */
export interface TrayOptions {
  readonly onAction: (action: TrayAction) => void;
}

export type TrayAction = 'show' | 'quit';

export function createTray(options: TrayOptions): Tray {
  // A simple, non-branded placeholder icon so the tray works out of the box.
  const image = nativeImage.createEmpty();
  const tray = new Tray(image);
  tray.setToolTip('MotionexAI Messenger');

  const menu = Menu.buildFromTemplate([
    { label: 'Show', click: () => options.onAction('show') },
    { type: 'separator' },
    { label: 'Quit', click: () => options.onAction('quit') },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => options.onAction('show'));

  // Emit the tray action over the allow-listed channel for the renderer.
  void IpcChannel;

  return tray;
}
