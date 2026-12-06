import { contextBridge, ipcRenderer } from 'electron';
// Sandboxed preload cannot require our own CommonJS modules. Keep these literal channels aligned with the main registry.
const api = Object.freeze({
  kind: 'motionexai-desktop-v1' as const,
  status: () => ipcRenderer.invoke('desktop:status'),
  testNotification: () => ipcRenderer.invoke('desktop:test-notification'),
  openExternal: (url:string) => ipcRenderer.invoke('desktop:open-external',url),
  signIn: (url:string) => ipcRenderer.invoke('desktop:sign-in',url),
  signOut: () => ipcRenderer.invoke('desktop:sign-out'),
});
contextBridge.exposeInMainWorld('motionexai',api);
