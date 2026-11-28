import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('happyHappyDesktop', {
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder') as Promise<string | null>,
  selectVlcExecutable: () => ipcRenderer.invoke('dialog:selectVlc') as Promise<string | null>,
  showNotification: (title: string, body: string) =>
    ipcRenderer.invoke('notify:show', { title, body }) as Promise<void>,
  getVersion: () => ipcRenderer.invoke('app:version') as Promise<string>,
  checkForUpdates: () =>
    ipcRenderer.invoke('updates:check') as Promise<{
      available: boolean;
      version?: string;
      currentVersion: string;
      message?: string;
    }>,
});
