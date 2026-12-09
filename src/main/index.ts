import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, powerMonitor } from 'electron';
import { openDatabase, type SqliteDatabase } from '../db/client';
import { JobRepository } from '../db/job-repo';
import { runMigrations } from '../db/migrate';
import { AreaCacheRepository } from '../db/repo/area-cache-repo';
import { AuditRepository } from '../db/repo/audit-repo';
import { AutoSendRepository } from '../db/repo/autosend-repo';
import { BusinessRepository } from '../db/repo/business-repo';
import { CampaignRepository } from '../db/repo/campaign-repo';
import { CategoryRepository } from '../db/repo/category-repo';
import { ContactPointRepository } from '../db/repo/contact-repo';
import { CrmRepository } from '../db/repo/crm-repo';
import { DailyRunRepository } from '../db/repo/daily-run-repo';
import { DiscoveryRepository } from '../db/repo/discovery-repo';
import { DraftRepository } from '../db/repo/draft-repo';
import { EvidenceRepository } from '../db/repo/evidence-repo';
import { ExtractRepository } from '../db/repo/extract-repo';
import { FactRepository } from '../db/repo/fact-repo';
import { FollowUpRepository } from '../db/repo/followup-repo';
import { InsightsRepository } from '../db/repo/insights-repo';
import { HomeRepository } from '../db/repo/home-repo';
import { IntelQueryRepository } from '../db/repo/intel-query-repo';
import { LearningRepository } from '../db/repo/learning-repo';
import { MarketRepository } from '../db/repo/market-repo';
import { MergeRepository } from '../db/repo/merge-repo';
import { OpportunityRepository } from '../db/repo/opportunity-repo';
import { OutreachRepository } from '../db/repo/outreach-repo';
import { PlaybookRepository } from '../db/repo/playbook-repo';
import { QuotaRepository } from '../db/repo/quota-repo';
import { ReminderRepository } from '../db/repo/reminder-repo';
import { ReplyRepository } from '../db/repo/reply-repo';
import { ResearchBundleRepository } from '../db/repo/research-bundle-repo';
import { ScheduledSendRepository } from '../db/repo/scheduled-send-repo';
import { Phase7EvidenceRepository } from '../db/repo/phase7-evidence-repo';
import { SearchPresetRepository } from '../db/repo/preset-repo';
import { ScoreRepository } from '../db/repo/score-repo';
import { SecretRepository } from '../db/repo/secret-repo';
import { ServiceRepository } from '../db/repo/service-repo';
import { SettingRepository } from '../db/repo/setting-repo';
import { SuppressionRepository } from '../db/repo/suppression-repo';
import { TemplateRepository } from '../db/repo/template-repo';
import { WebsiteRepository } from '../db/repo/website-repo';
import { IPC_CHANNELS } from '../shared/ipc-contract';
import type {
  DailyProgressEvent,
  DraftProgressEvent,
  ExportProgressEvent,
  ResearchProgressEvent,
  ScoringProgressEvent,
} from '../shared/types';
import { GlobalRateGovernor } from '../worker/governor';
import { MainDraftRunner } from './ai/draft-runner';
import { CatalogDataLoader } from './data-loader';
import { MainMiniAuditPdfExporter } from './export/audit-pdf';
import { MainExporter } from './export/exporter';
import { MainGmailSender } from './gmail/send';
import { MainAutoSendExecutor } from './outreach/autosend-executor';
import { MainSecretVault } from './gmail/token-store';
import { MainBackupService } from './hardening/backup-service';
import { MainRetentionService } from './hardening/retention-service';
import { buildAppStatus, registerIpcHandlers, type IpcDependencies } from './ipc';
import { createLogger } from './logger';
import { ScheduledSendRunner } from './outreach/scheduled-send-runner';
import { showDesktopNotification } from './notifications';
import { MainRenderWindowManager } from './render-window';
import { DailyLeadDropCoordinator } from './scheduler/daily-coordinator';
import { DAILY_LEAD_DROP_CLI_FLAG, WindowsTaskScheduler } from './scheduler/task-scheduler';
import { attachWindowSecurityGuards, installSessionSecurity } from './security';
import { recoverInterruptedStartupState } from './startup-recovery';
import { MainPsiService } from './webintel/psi-service';
import { WorkerHost } from './worker-host';

const appStartTimeMs = Date.now();
let startupMeasuredMs = 0;

const logger = createLogger({ name: 'my-buddy-main' });

let mainWindow: BrowserWindow | null = null;
let db: SqliteDatabase | null = null;
let workerHost: WorkerHost | null = null;
let scheduledSendRunner: ScheduledSendRunner | null = null;
let dailyCoordinator: DailyLeadDropCoordinator | null = null;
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

function broadcastDiscoveryProgress(payload: { campaignId: string; runId: string }): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_DISCOVERY_PROGRESS, payload);
}

function broadcastResearchProgress(payload: ResearchProgressEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_RESEARCH_PROGRESS, payload);
}

function broadcastScoringProgress(payload: ScoringProgressEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_SCORING_PROGRESS, payload);
}

function broadcastDraftProgress(payload: DraftProgressEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_DRAFT_PROGRESS, payload);
}

function broadcastExportProgress(payload: ExportProgressEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_EXPORT_PROGRESS, payload);
}

function broadcastDailyProgress(payload: DailyProgressEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(IPC_CHANNELS.EVENT_DAILY_PROGRESS, payload);
}

function createMainWindow(devServerOrigin: string | null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 920,
    minHeight: 620,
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

    const buildDbBoundDeps = (activeDb: SqliteDatabase) => {
      const jobRepo = new JobRepository(activeDb);
      const serviceRepo = new ServiceRepository(activeDb);
      const playbookRepo = new PlaybookRepository(activeDb);
      const campaignRepo = new CampaignRepository(activeDb);
      const templateRepo = new TemplateRepository(activeDb);
      const settingRepo = new SettingRepository(activeDb);
      const areaCacheRepo = new AreaCacheRepository(activeDb);
      const businessRepo = new BusinessRepository(activeDb);
      const mergeRepo = new MergeRepository(activeDb);
      const discoveryRepo = new DiscoveryRepository(activeDb);
      const extractRepo = new ExtractRepository(activeDb);
      const quotaRepo = new QuotaRepository(activeDb);
      const evidenceRepo = new EvidenceRepository(activeDb);
      const websiteRepo = new WebsiteRepository(activeDb);
      const contactRepo = new ContactPointRepository(activeDb);
      const factRepo = new FactRepository(activeDb);
      const researchBundleRepo = new ResearchBundleRepository(activeDb);
      const opportunityRepo = new OpportunityRepository(activeDb);
      const scoreRepo = new ScoreRepository(activeDb);
      const intelQueryRepo = new IntelQueryRepository(activeDb);
      const auditRepo = new AuditRepository(activeDb);
      const draftRepo = new DraftRepository(activeDb);
      const outreachRepo = new OutreachRepository(activeDb);
      const suppressionRepo = new SuppressionRepository(activeDb);
      const crmRepo = new CrmRepository(activeDb);
      const reminderRepo = new ReminderRepository(activeDb);
      const insightsRepo = new InsightsRepository(activeDb);
      const homeRepo = new HomeRepository(activeDb);
      const marketRepo = new MarketRepository(activeDb);
      const dailyRepo = new DailyRunRepository(activeDb);
      const scheduledSendRepo = new ScheduledSendRepository(activeDb);
      const phase7Repo = new Phase7EvidenceRepository(activeDb);
      const categoryRepo = new CategoryRepository(activeDb);
      const presetRepo = new SearchPresetRepository(activeDb);
      const autoSendRepo = new AutoSendRepository(activeDb);
      const followupRepo = new FollowUpRepository(activeDb);
      const replyRepo = new ReplyRepository(activeDb);
      const learningRepo = new LearningRepository(activeDb);
      const secretRepo = new SecretRepository(activeDb);
      const secretVault = new MainSecretVault(secretRepo);
      const mainGovernor = new GlobalRateGovernor({ quotaRepo, logger });
      const psiService = new MainPsiService(activeDb, secretVault, { governor: mainGovernor });
      const notifyDesktop = (title: string, body: string): void => {
        showDesktopNotification(title, body, logger);
      };
      const isHeavyJobActive = (): boolean =>
        jobRepo
          .listRecent(40)
          .some(
            (j) =>
              j.status === 'running' &&
              (j.type === 'campaign_discovery' ||
                j.type === 'extract_refresh' ||
                j.type === 'campaign_website_research' ||
                j.type === 'daily.lead_drop'),
          );
      const draftRunner = new MainDraftRunner(activeDb, secretVault, mainGovernor, {
        getFreeSystemMb: () => Math.round(os.freemem() / (1024 * 1024)),
        isMemoryGuardPaused: () => workerHost?.getTelemetry().memoryGuardPaused ?? false,
        isHeavyJobActive,
        isRenderWindowActive: () => renderManager.isRenderingActive(),
      });
      const gmailSender = new MainGmailSender(activeDb, secretVault);
      const auditPdfExporter = new MainMiniAuditPdfExporter(activeDb, renderManager);
      const exporter = new MainExporter(activeDb);
      const autoSendExecutor = new MainAutoSendExecutor(
        activeDb,
        gmailSender,
        logger,
        notifyDesktop,
      );
      scheduledSendRunner = new ScheduledSendRunner(
        activeDb,
        gmailSender,
        logger,
        30_000,
        autoSendExecutor,
      );
      dailyCoordinator = new DailyLeadDropCoordinator(
        activeDb,
        jobRepo,
        workerHost!,
        draftRunner,
        taskScheduler,
        logger,
        () => powerMonitor.isOnBatteryPower(),
        broadcastDailyProgress,
        broadcastDraftProgress,
        notifyDesktop,
      );

      return {
        jobRepo,
        serviceRepo,
        playbookRepo,
        campaignRepo,
        templateRepo,
        settingRepo,
        areaCacheRepo,
        businessRepo,
        mergeRepo,
        discoveryRepo,
        extractRepo,
        quotaRepo,
        evidenceRepo,
        websiteRepo,
        contactRepo,
        factRepo,
        researchBundleRepo,
        opportunityRepo,
        scoreRepo,
        intelQueryRepo,
        auditRepo,
        draftRepo,
        outreachRepo,
        suppressionRepo,
        crmRepo,
        reminderRepo,
        insightsRepo,
        homeRepo,
        marketRepo,
        dailyRepo,
        scheduledSendRepo,
        phase7Repo,
        categoryRepo,
        presetRepo,
        autoSendRepo,
        followupRepo,
        autoSendExecutor,
        replyRepo,
        learningRepo,
        psiService,
        auditPdfExporter,
        dailyCoordinator,
        exporter,
        secretVault,
        draftRunner,
        gmailSender,
        isHeavyJobActive,
        notify: notifyDesktop,
      };
    };

    const dbPath = resolveDbPath();
    const extractsDir = path.join(path.dirname(dbPath), 'extracts');
    const artifactsDir = path.join(path.dirname(dbPath), 'artifacts');
    fs.mkdirSync(extractsDir, { recursive: true });
    fs.mkdirSync(artifactsDir, { recursive: true });

    db = openDatabase({ dbPath });
    const appliedMigrations = runMigrations(db);
    const startupRecovery = recoverInterruptedStartupState(db);
    logger.info(
      { dbPath, appliedMigrations, startupRecovery },
      'SQLite initialized, migrated, and startup crash recovery reconciled',
    );

    const renderManager = new MainRenderWindowManager(artifactsDir);
    const dataLoader = new CatalogDataLoader(logger);
    const taskScheduler = new WindowsTaskScheduler({
      currentExePath: app.getPath('exe'),
      isPackaged: app.isPackaged,
      logger,
    });

    const workerEntryPath = path.join(__dirname, 'worker.js');
    workerHost = new WorkerHost(
      workerEntryPath,
      dbPath,
      dataLoader.getDataDir(),
      logger,
      broadcastStatus,
      broadcastDiscoveryProgress,
      broadcastResearchProgress,
      broadcastScoringProgress,
      broadcastDailyProgress,
      (payload) => {
        void dailyCoordinator?.handleReadyForDrafting(payload);
      },
    );

    const backupService = new MainBackupService(
      {
        getDbPath: () => dbPath,
        getCurrentDb: () => db!,
        setCurrentDb: (nextDb) => {
          db = nextDb;
          const nextApplied = runMigrations(nextDb);
          if (ipcDeps) {
            Object.assign(ipcDeps, buildDbBoundDeps(nextDb), { appliedMigrations: nextApplied });
          }
        },
        pauseBackgroundWork: async () => {
          scheduledSendRunner?.stop();
          if (workerHost) {
            await workerHost.stop();
          }
        },
        resumeBackgroundWork: () => {
          workerHost?.start();
          scheduledSendRunner?.start();
          broadcastStatus();
        },
      },
      logger,
    );
    const retentionService = new MainRetentionService(
      () => db!,
      () => artifactsDir,
    );

    const initialDeps = buildDbBoundDeps(db);
    const existingServices = initialDeps.serviceRepo.list();
    const seedResult = dataLoader.loadSeedPlaybooks(existingServices);
    if (seedResult.defaults.length > 0) {
      initialDeps.playbookRepo.seedDefaultsIfMissing(seedResult.defaults);
    }

    ipcDeps = {
      ...initialDeps,
      backupService,
      retentionService,
      renderManager,
      taskScheduler,
      dataLoader,
      workerHost,
      logger,
      dbPath,
      extractsDir,
      artifactsDir,
      appliedMigrations,
      getStartupMs: () => (startupMeasuredMs > 0 ? startupMeasuredMs : Date.now() - appStartTimeMs),
      broadcastStatus,
      broadcastDiscoveryProgress,
      broadcastResearchProgress,
      broadcastScoringProgress,
      broadcastDraftProgress,
      broadcastExportProgress,
    };

    registerIpcHandlers(ipcDeps);
    workerHost.start();
    scheduledSendRunner?.start();
    void dailyCoordinator?.initializeOnStartup({
      launchedWithDailyArg: process.argv.includes(DAILY_LEAD_DROP_CLI_FLAG),
    });
    const dailyBackupTimer = setTimeout(() => {
      void backupService.runDailyBackupIfDue().catch((err) => {
        logger.warn({ err }, 'Startup daily SQLite backup check failed');
      });
    }, 8000);
    dailyBackupTimer.unref();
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
      if (scheduledSendRunner) {
        scheduledSendRunner.stop();
        scheduledSendRunner = null;
      }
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
