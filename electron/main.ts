import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import { spawn, ChildProcess } from 'child_process';
import net from 'net';
import { NativePcRuntime } from './pcRuntime';

let mainWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;
let isQuitting = false;
let serverStartedByElectron = false;

const PORT = 3000;
const pcRuntime = new NativePcRuntime();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function isPortOpen(port: number, timeout = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.end();
      resolve(true);
    });
    socket.setTimeout(timeout);
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => {
      resolve(false);
    });
  });
}

function waitForServer(port: number, timeout = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
        socket.end();
        resolve();
      });
      socket.on('error', () => {
        if (Date.now() - start > timeout) {
          reject(new Error('Server start timeout'));
        } else {
          setTimeout(check, 350);
        }
      });
    };
    check();
  });
}

async function startBackendServer() {
  if (await isPortOpen(PORT)) {
    serverStartedByElectron = false;
    return;
  }
  if (serverProcess && !serverProcess.killed) {
    return;
  }

  const appRoot = app.getAppPath();
  const bundledServer = path.join(appRoot, 'dist-electron', 'server.cjs');
  const devServerTs = path.join(appRoot, 'server.ts');
  const tsxBin = path.join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  serverStartedByElectron = true;

  let child: ChildProcess;
  if (fs.existsSync(bundledServer)) {
    child = spawn(process.execPath, [bundledServer], {
      cwd: appRoot,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: String(PORT),
        NODE_ENV: 'production',
      },
      stdio: 'inherit',
    });
  } else {
    child = spawn(process.execPath, [tsxBin, devServerTs], {
      cwd: appRoot,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: String(PORT),
        NODE_ENV: process.env.NODE_ENV || 'production',
      },
      stdio: 'inherit',
    });
  }

  serverProcess = child;

  child.on('exit', () => {
    if (serverProcess === child) {
      serverProcess = null;
    }
    if (!isQuitting && serverStartedByElectron) {
      setTimeout(() => {
        if (!isQuitting) {
          void startBackendServer();
        }
      }, 1500);
    }
  });

  try {
    await waitForServer(PORT, 15000);
  } catch {
    // Recovery loop continues automatically
  }
}

function registerDesktopIpc() {
  pcRuntime.init();

  ipcMain.handle('sentex:pc:health', async () => {
    return pcRuntime.getHealth();
  });

  ipcMain.handle('sentex:pc:reconnect', async () => {
    return pcRuntime.init();
  });

  ipcMain.handle('sentex:pc:getAutoStart', async () => {
    return pcRuntime.getAutoStart();
  });

  ipcMain.handle('sentex:pc:setAutoStart', async (_event, enabled: boolean) => {
    return pcRuntime.setAutoStart(Boolean(enabled));
  });

  ipcMain.handle(
    'sentex:pc:execute',
    async (
      _event,
      payload: { action?: string; params?: Record<string, unknown>; approved?: boolean }
    ) => {
      if (!payload || typeof payload.action !== 'string') {
        return { ok: false, status: 'error', error: 'Invalid desktop command request.' };
      }
      return await pcRuntime.execute(payload.action, payload.params || {}, Boolean(payload.approved));
    }
  );
}

async function createWindow() {
  await startBackendServer();

  const appRoot = app.getAppPath();
  const compiledPreload = path.join(appRoot, 'dist-electron', 'preload.cjs');

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 360,
    minHeight: 600,
    title: 'SENTEX AI',
    icon: path.join(appRoot, 'public', 'assets', 'aistudio', 'logo_original_same_shape_blue_e5137619.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      ...(fs.existsSync(compiledPreload) ? { preload: compiledPreload } : {}),
    },
    autoHideMenuBar: true,
  });

  await mainWindow.loadURL(`http://127.0.0.1:${PORT}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    registerDesktopIpc();
    createWindow().catch((err) => {
      console.error('Failed to create SENTEX Electron window:', err);
    });
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  isQuitting = true;
  if (serverProcess && serverStartedByElectron) {
    serverProcess.kill();
    serverProcess = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('quit', () => {
  isQuitting = true;
  if (serverProcess && serverStartedByElectron) {
    serverProcess.kill();
    serverProcess = null;
  }
});
