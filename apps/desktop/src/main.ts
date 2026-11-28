import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { buildApp, type AppServerContext } from '@happy-happy/backend/dist/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;
let serverContext: AppServerContext | null = null;

function getOrCreateLocalSecrets(userData: string): { jwtSecret: string; signedUrlSecret: string } {
  const secretPath = path.join(userData, '.hh-secrets.json');
  try {
    if (fs.existsSync(secretPath)) {
      const parsed = JSON.parse(fs.readFileSync(secretPath, 'utf-8')) as {
        jwtSecret?: string;
        signedUrlSecret?: string;
      };
      if (parsed.jwtSecret && parsed.signedUrlSecret) {
        return { jwtSecret: parsed.jwtSecret, signedUrlSecret: parsed.signedUrlSecret };
      }
    }
  } catch {
    // Regenerate below if unreadable
  }
  const secrets = {
    jwtSecret: crypto.randomBytes(32).toString('hex'),
    signedUrlSecret: crypto.randomBytes(32).toString('hex'),
  };
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(secretPath, JSON.stringify(secrets), { mode: 0o600 });
  return secrets;
}

function backupPgliteBeforeMigration(pgliteDir: string): void {
  const pgVersionFile = path.join(pgliteDir, 'PG_VERSION');
  if (!fs.existsSync(pgVersionFile)) return;
  const backupDir = `${pgliteDir}.backup`;
  try {
    fs.rmSync(backupDir, { recursive: true, force: true });
    fs.cpSync(pgliteDir, backupDir, { recursive: true });
  } catch {
    // Best-effort pre-migration backup; never delete primary user data
  }
}

async function startEmbeddedBackend(): Promise<number> {
  const userData = app.getPath('userData');
  const pgliteDataDir = path.join(userData, 'pglite');
  backupPgliteBeforeMigration(pgliteDataDir);
  const secrets = getOrCreateLocalSecrets(userData);

  serverContext = await buildApp({
    nodeEnv: app.isPackaged ? 'production' : 'development',
    host: '127.0.0.1',
    port: 0,
    corsOrigin: 'desktop',
    jwtSecret: secrets.jwtSecret,
    signedUrlSecret: secrets.signedUrlSecret,
    pgliteDataDir,
    downloadsDir: path.join(app.getPath('downloads'), 'Happy Happy'),
    tempProcessingDir: path.join(userData, 'tmp'),
    imageCacheDir: path.join(userData, 'image-cache'),
  });

  await serverContext.app.listen({ port: 0, host: '127.0.0.1' });
  const address = serverContext.app.server.address();
  if (typeof address === 'object' && address) {
    return address.port;
  }
  throw new Error('Embedded backend failed to bind to an ephemeral port');
}

async function createWindow() {
  let apiPort: number;
  try {
    apiPort = await startEmbeddedBackend();
  } catch (err) {
    const userData = app.getPath('userData');
    dialog.showErrorBox(
      'Happy Happy — Startup Error',
      `Failed to initialize the local media engine or database.\n\nYour user data at:\n${path.join(userData, 'pglite')}\nhas been preserved.\n\nDetails: ${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Happy Happy',
    icon: path.resolve(__dirname, '../assets/icon-512.png'),
    backgroundColor: '#17191D',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Prevent arbitrary in-app navigation to external origins
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = process.env.VITE_DEV_SERVER_URL;
    if (targetUrl.startsWith('file://')) return;
    if (allowedDev && targetUrl.startsWith(allowedDev)) return;
    event.preventDefault();
    if (targetUrl.startsWith('https://') || targetUrl.startsWith('http://')) {
      void shell.openExternal(targetUrl);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const apiBase = `http://127.0.0.1:${apiPort}`;
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(`${devUrl}?apiBase=${encodeURIComponent(apiBase)}`);
  } else {
    const packagedWeb = path.resolve(__dirname, '../web-dist/index.html');
    const devWeb = path.resolve(__dirname, '../../web/dist/index.html');
    const targetFile = fs.existsSync(packagedWeb) ? packagedWeb : devWeb;
    await mainWindow.loadFile(targetFile, { query: { apiBase } });
  }
}

ipcMain.handle('dialog:selectFolder', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  return res.canceled ? null : res.filePaths[0] || null;
});

ipcMain.handle('dialog:selectVlc', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
  });
  return res.canceled ? null : res.filePaths[0] || null;
});

ipcMain.handle('notify:show', (_evt, payload: unknown) => {
  if (!payload || typeof payload !== 'object') return;
  const { title, body } = payload as { title?: unknown; body?: unknown };
  if (typeof title !== 'string' || typeof body !== 'string') return;
  if (Notification.isSupported()) {
    new Notification({
      title: title.slice(0, 100),
      body: body.slice(0, 300),
    }).show();
  }
});

ipcMain.handle('app:version', () => app.getVersion());

ipcMain.handle('updates:check', async () => {
  const currentVersion = app.getVersion();
  // Auto-updates remain disabled until a real signed update feed is configured
  return {
    available: false,
    currentVersion,
    message: app.isPackaged
      ? `Running v${currentVersion}. Automatic update feed is not yet published.`
      : 'Running in development mode.',
  };
});

app.whenReady().then(createWindow);

app.on('window-all-closed', async () => {
  if (serverContext) {
    await serverContext.app.close().catch(() => {});
    await serverContext.dbContext.close().catch(() => {});
    serverContext = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
