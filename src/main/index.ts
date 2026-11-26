import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { openDatabase, type SqliteDatabase } from '../db/client';
import { JobRepository } from '../db/job-repo';
import { runMigrations } from '../db/migrate';
import { CampaignRepository } from '../db/repo/campaign-repo';
import { PlaybookRepository } from '../db/repo/playbook-repo';
import { ServiceRepository } from '../db/repo/service-repo';
import { SettingRepository } from '../db/repo/setting-repo';
import { TemplateRepository } from '../db/repo/template-repo';
import { IPC_CHANNELS } from '../shared/ipc-contract';
import { CatalogDataLoader } from './data-loader';
import { buildAppStatus, registerIpcHandlers, type IpcDependencies } from './ipc';
import { createLogger } from './logger';
import { attachWindowSecurityGuards, installSessionSecurity } from './security';
import { WorkerHost } from './worker-host';

const appStartTimeMs = Date.now();
let startupMeasuredMs = 0;

const logger = createLogger({ name: 'my-buddy-main' });

let mainWindow: BrowserWindow | null = null;
let db: SqliteDatabase | null = null;
let workerHost: WorkerHost | null = null;
let ipcDeps: IpcDependencies | null = null;
let isQuitting = false;

function resolveDbPath(): string {
  const overrideDir = process.env.MY_BUDDY_DATA_DIR?.trim();
  const baseDir = overrideDir && overrideDir.length > 0 ? overrideDir : app.getPath('userData');
  fs.mkdirSync(baseDir, { recursive: true });
  return path.join(baseDir, 'my-buddy.db');
}

function getDevServerOrigin(): string | null {
  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (!rendererUrl) {
    return null;
  }
  try {
    return new URL(rendererUrl).origin;
  } catch {
    return null;
  }
}

function broadcastStatus(): void {
  if (!mainWindow || mainWindow.isDestroyed() || !ipcDeps) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_STATUS_UPDATE, buildAppStatus(ipcDeps));
}

function createMainWindow(devServerOrigin: string | null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 880,
    minHeight: 600,
    show: false,
    title: 'My Buddy AI',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  attachWindowSecurityGuards(win, devServerOrigin, logger);

  win.once('ready-to-show', () => {
    if (startupMeasuredMs === 0) {
      startupMeasuredMs = Date.now() - appStartTimeMs;
      logger.info({ startupMs: startupMeasuredMs }, 'Main window ready-to-show');
    }
    win.show();
    broadcastStatus();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const devServerOrigin = getDevServerOrigin();
    installSessionSecurity(devServerOrigin, logger);

    const dbPath = resolveDbPath();
    db = openDatabase({ dbPath });
    const appliedMigrations = runMigrations(db);
    logger.info({ dbPath, appliedMigrations }, 'SQLite initialized and migrated');

    const jobRepo = new JobRepository(db);
    const serviceRepo = new ServiceRepository(db);
    const playbookRepo = new PlaybookRepository(db);
    const campaignRepo = new CampaignRepository(db);
    const templateRepo = new TemplateRepository(db);
    const settingRepo = new SettingRepository(db);
    const dataLoader = new CatalogDataLoader(logger);

    const existingServices = serviceRepo.list();
    const seedResult = dataLoader.loadSeedPlaybooks(existingServices);
    if (seedResult.defaults.length > 0) {
      playbookRepo.seedDefaultsIfMissing(seedResult.defaults);
    }

    const workerEntryPath = path.join(__dirname, 'worker.js');
    workerHost = new WorkerHost(workerEntryPath, dbPath, logger, broadcastStatus);

    ipcDeps = {
      jobRepo,
      serviceRepo,
      playbookRepo,
      campaignRepo,
      templateRepo,
      settingRepo,
      dataLoader,
      workerHost,
      logger,
      dbPath,
      appliedMigrations,
      getStartupMs: () => (startupMeasuredMs > 0 ? startupMeasuredMs : Date.now() - appStartTimeMs),
      broadcastStatus,
    };

    registerIpcHandlers(ipcDeps);
    workerHost.start();
    mainWindow = createMainWindow(devServerOrigin);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow(devServerOrigin);
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (isQuitting) {
    return;
  }
  isQuitting = true;
  event.preventDefault();

  void (async () => {
    try {
      if (workerHost) {
        await workerHost.stop();
      }
      if (db) {
        db.close();
        db = null;
      }
      logger.info('Clean shutdown completed');
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
    } finally {
      app.exit(0);
    }
  })();
});
