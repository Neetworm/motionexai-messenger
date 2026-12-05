import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannel, type IpcChannelValue } from '../shared/ipc-channels';

/**
 * Preload script.
 *
 * Runs in an isolated context and exposes a minimal, explicitly allow-listed
 * API to the renderer via contextBridge. The renderer never has direct access
 * to `ipcRenderer`, Node, or the file system — only these safe methods.
 */
const api = {
  notify: (title: string, body: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannel.NOTIFY, title, body),

  trayAction: (action: 'show' | 'quit'): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannel.TRAY_ACTION, action),

  openExternal: (url: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannel.OPEN_EXTERNAL, url),

  getVersion: (): Promise<string> => ipcRenderer.invoke(IpcChannel.GET_VERSION),

  /** Typed channel list, for documentation and consumer guarding. */
  channels: Object.freeze<Record<IpcChannelValue, string>>({
    [IpcChannel.NOTIFY]: IpcChannel.NOTIFY,
    [IpcChannel.TRAY_ACTION]: IpcChannel.TRAY_ACTION,
    [IpcChannel.OPEN_EXTERNAL]: IpcChannel.OPEN_EXTERNAL,
    [IpcChannel.GET_VERSION]: IpcChannel.GET_VERSION,
  }),
};

contextBridge.exposeInMainWorld('motionexai', api);

export type DesktopApi = typeof api;
