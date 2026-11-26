import { app, ipcMain } from 'electron';
import type { Logger } from 'pino';
import { parseAndValidatePlaybook } from '../core/catalog/playbook-loader';
import type { JobRepository } from '../db/job-repo';
import type { CampaignRepository } from '../db/repo/campaign-repo';
import type { PlaybookRepository } from '../db/repo/playbook-repo';
import type { ServiceRepository } from '../db/repo/service-repo';
import type { SettingRepository } from '../db/repo/setting-repo';
import type { TemplateRepository } from '../db/repo/template-repo';
import { IPC_CHANNELS } from '../shared/ipc-contract';
import {
  parseCategoryCodeInput,
  parseCreateCampaignFromTemplateInput,
  parseCreateCampaignInput,
  parseCreateServiceInput,
  parseCreateTemplateInput,
  parseDuplicateCampaignInput,
  parseDuplicateTemplateInput,
  parseEnqueueDummyInput,
  parseIdInput,
  parseListJobsInput,
  parseSetServiceActiveInput,
  parseUpdateCampaignInput,
  parseUpdatePlaybookInput,
  parseUpdateProfileInput,
  parseUpdateServiceInput,
  parseUpdateTemplateInput,
  parseValidatePlaybookInput,
} from '../shared/ipc-validation';
import type { AppStatus, PlaybookLoadError } from '../shared/schemas';
import type { CatalogDataLoader } from './data-loader';
import type { WorkerHost } from './worker-host';

export interface IpcDependencies {
  jobRepo: JobRepository;
  serviceRepo: ServiceRepository;
  playbookRepo: PlaybookRepository;
  campaignRepo: CampaignRepository;
  templateRepo: TemplateRepository;
  settingRepo: SettingRepository;
  dataLoader: CatalogDataLoader;
  workerHost: WorkerHost;
  logger: Logger;
  dbPath: string;
  appliedMigrations: string[];
  getStartupMs: () => number;
  broadcastStatus: () => void;
}

const BYTES_PER_MB = 1024 * 1024;

function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    // Strip any accidental Windows/POSIX paths from surfaced error strings
    return err.message.replace(/[A-Za-z]:\\[^\s'"]+/g, '[path]');
  }
  return 'An unexpected error occurred';
}

function handleSafely<T>(logger: Logger, action: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    const cleanMessage = sanitizeErrorMessage(err);
    logger.warn({ action, error: cleanMessage }, 'IPC request failed');
    throw new Error(cleanMessage);
  }
}

export function buildAppStatus(deps: IpcDependencies): AppStatus {
  const telemetry = deps.workerHost.getTelemetry();
  return {
    appName: 'My Buddy AI',
    appVersion: app.getVersion(),
    startupMs: deps.getStartupMs(),
    platform: `${process.platform} (${process.arch})`,
    workerState: telemetry.workerState,
    workerPid: telemetry.workerPid,
    memoryGuardPaused: telemetry.memoryGuardPaused,
    memoryGuardReason: telemetry.memoryGuardReason,
    freeSystemMB: telemetry.freeSystemMB,
    totalSystemMB: telemetry.totalSystemMB,
    mainRssMB: Math.round(process.memoryUsage().rss / BYTES_PER_MB),
    workerRssMB: telemetry.workerRssMB,
    dbPath: deps.dbPath,
    appliedMigrations: [...deps.appliedMigrations],
  };
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  // Phase 0 ------------------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.APP_GET_STATUS, () => buildAppStatus(deps));

  ipcMain.handle(IPC_CHANNELS.JOBS_ENQUEUE_DUMMY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'jobs.enqueueDummy', () => {
      const payload = parseEnqueueDummyInput(rawInput);
      const job = deps.jobRepo.enqueueDummy(payload);
      deps.logger.info({ jobId: job.id, label: payload.label }, 'Enqueued dummy background job');
      deps.workerHost.wake();
      deps.broadcastStatus();
      return job;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.JOBS_LIST_RECENT, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'jobs.listRecent', () => {
      const { limit } = parseListJobsInput(rawInput);
      return deps.jobRepo.listRecent(limit);
    }),
  );

  // Phase 1: Services --------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.SERVICES_LIST, () =>
    handleSafely(deps.logger, 'services.list', () => deps.serviceRepo.list()),
  );

  ipcMain.handle(IPC_CHANNELS.SERVICES_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'services.create', () => {
      const input = parseCreateServiceInput(rawInput);
      return deps.serviceRepo.create(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SERVICES_UPDATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'services.update', () => {
      const input = parseUpdateServiceInput(rawInput);
      return deps.serviceRepo.update(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SERVICES_SET_ACTIVE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'services.setActive', () => {
      const input = parseSetServiceActiveInput(rawInput);
      return deps.serviceRepo.setActive(input.id, input.active);
    }),
  );

  // Phase 1: Categories & Playbooks ------------------------------------------
  ipcMain.handle(IPC_CHANNELS.CATALOG_LIST_CATEGORIES, () =>
    handleSafely(deps.logger, 'catalog.listCategories', () => deps.dataLoader.loadCategories()),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_LIST_PLAYBOOKS, () =>
    handleSafely(deps.logger, 'catalog.listPlaybooks', () => {
      const categoriesResult = deps.dataLoader.loadCategories();
      const services = deps.serviceRepo.list();
      const playbooks = deps.playbookRepo.list(categoriesResult.categories, services);

      const errors: PlaybookLoadError[] = categoriesResult.errors.map((message) => ({
        source: 'categories.json',
        message,
      }));
      for (const pb of playbooks) {
        for (const errMsg of pb.validationErrors) {
          errors.push({ source: pb.categoryCode, message: errMsg });
        }
      }

      return { playbooks, errors };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_GET_PLAYBOOK, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.getPlaybook', () => {
      const { categoryCode } = parseCategoryCodeInput(rawInput);
      const categoriesResult = deps.dataLoader.loadCategories();
      const services = deps.serviceRepo.list();
      const playbook = deps.playbookRepo.getByCategoryCode(
        categoryCode,
        categoriesResult.categories,
        services,
      );
      if (!playbook) {
        throw new Error(`Playbook for category "${categoryCode}" not found`);
      }
      return playbook;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_VALIDATE_PLAYBOOK, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.validatePlaybook', () => {
      const input = parseValidatePlaybookInput(rawInput);
      const categoriesResult = deps.dataLoader.loadCategories();
      if (categoriesResult.errors.length > 0) {
        return {
          valid: false,
          errors: categoriesResult.errors,
          parsed: null,
        };
      }
      const services = deps.serviceRepo.list();
      return parseAndValidatePlaybook(
        input.rawJson,
        `${input.categoryCode}.json`,
        categoriesResult.categories,
        services,
        input.categoryCode,
      );
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_UPDATE_PLAYBOOK, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.updatePlaybook', () => {
      const input = parseUpdatePlaybookInput(rawInput);
      const categoriesResult = deps.dataLoader.loadCategories();
      if (categoriesResult.errors.length > 0) {
        throw new Error(categoriesResult.errors.join('; '));
      }
      const services = deps.serviceRepo.list();
      return deps.playbookRepo.upsert(
        input.categoryCode,
        input.rules,
        categoriesResult.categories,
        services,
      );
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_RESET_PLAYBOOK, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.resetPlaybook', () => {
      const { categoryCode } = parseCategoryCodeInput(rawInput);
      const categoriesResult = deps.dataLoader.loadCategories();
      if (categoriesResult.errors.length > 0) {
        throw new Error(categoriesResult.errors.join('; '));
      }
      const services = deps.serviceRepo.list();
      const defaultRules = deps.dataLoader.loadDefaultPlaybookForCategory(categoryCode, services);
      return deps.playbookRepo.upsert(
        categoryCode,
        defaultRules,
        categoriesResult.categories,
        services,
      );
    }),
  );

  // Phase 1: Campaigns -------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_LIST, () =>
    handleSafely(deps.logger, 'campaigns.list', () => deps.campaignRepo.list()),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_GET, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.get', () => {
      const { id } = parseIdInput(rawInput, 'campaigns.get');
      const campaign = deps.campaignRepo.getById(id);
      if (!campaign) {
        throw new Error(`Campaign "${id}" not found`);
      }
      return campaign;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.create', () => {
      const input = parseCreateCampaignInput(rawInput);
      const categories = deps.dataLoader.loadCategories().categories;
      const services = deps.serviceRepo.list();
      const playbooks = deps.playbookRepo.list(categories, services);
      return deps.campaignRepo.create(input, categories, playbooks, services);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_UPDATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.update', () => {
      const input = parseUpdateCampaignInput(rawInput);
      const categories = deps.dataLoader.loadCategories().categories;
      const services = deps.serviceRepo.list();
      const playbooks = deps.playbookRepo.list(categories, services);
      return deps.campaignRepo.update(input, categories, playbooks, services);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_DUPLICATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.duplicate', () => {
      const input = parseDuplicateCampaignInput(rawInput);
      return deps.campaignRepo.duplicate(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_DELETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.delete', () => {
      const { id } = parseIdInput(rawInput, 'campaigns.delete');
      const deleted = deps.campaignRepo.delete(id);
      if (!deleted) {
        throw new Error(`Campaign "${id}" not found`);
      }
      return { deleted: true };
    }),
  );

  // Phase 1: Templates -------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.TEMPLATES_LIST, () =>
    handleSafely(deps.logger, 'templates.list', () => deps.templateRepo.list()),
  );

  ipcMain.handle(IPC_CHANNELS.TEMPLATES_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'templates.create', () => {
      const input = parseCreateTemplateInput(rawInput);
      return deps.templateRepo.create(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.TEMPLATES_UPDATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'templates.update', () => {
      const input = parseUpdateTemplateInput(rawInput);
      return deps.templateRepo.rename(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.TEMPLATES_DUPLICATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'templates.duplicate', () => {
      const input = parseDuplicateTemplateInput(rawInput);
      return deps.templateRepo.duplicate(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.TEMPLATES_DELETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'templates.delete', () => {
      const { id } = parseIdInput(rawInput, 'templates.delete');
      const deleted = deps.templateRepo.delete(id);
      if (!deleted) {
        throw new Error(`Template "${id}" not found`);
      }
      return { deleted: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.TEMPLATES_CREATE_CAMPAIGN, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'templates.createCampaignFromTemplate', () => {
      const input = parseCreateCampaignFromTemplateInput(rawInput);
      const categories = deps.dataLoader.loadCategories().categories;
      const services = deps.serviceRepo.list();
      const playbooks = deps.playbookRepo.list(categories, services);
      return deps.templateRepo.createCampaignFromTemplate(
        input,
        categories,
        playbooks,
        services,
      );
    }),
  );

  // Phase 1: Settings --------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_PROFILE, () =>
    handleSafely(deps.logger, 'settings.getProfile', () => deps.settingRepo.getProfile()),
  );

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE_PROFILE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'settings.updateProfile', () => {
      const input = parseUpdateProfileInput(rawInput);
      return deps.settingRepo.updateProfile(input);
    }),
  );
}
