/// <reference types="vite/client" />

interface HappyHappyDesktopBridge {
  selectFolder: () => Promise<string | null>;
  selectVlcExecutable: () => Promise<string | null>;
  showNotification: (title: string, body: string) => Promise<void>;
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<{ available: boolean; version?: string; currentVersion: string; message?: string }>;
}

declare global {
  interface Window {
    __HH_API_BASE__?: string;
    happyHappyDesktop?: HappyHappyDesktopBridge;
  }
}

export {};
