import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, dialog, ipcMain, powerMonitor, shell } from 'electron';
import { z } from 'zod';
import type { Logger } from 'pino';
import { buildDefaultPlaybookForCustomCategory } from '../core/catalog/custom-playbook';
import { parseAndValidatePlaybook } from '../core/catalog/playbook-loader';
import { parseNaturalLanguageSearchQuery } from '../core/discovery/nl-query-parser';
import { parseDirectUrlIntakeLines } from '../core/discovery/url-intake';
import { buildPreviewMockupTemplate } from '../core/outreach';
import {
  buildNominatimSearchParams,
  normalizeAreaQueryKey,
  parseManualBoundingBox,
  parseNominatimResponse,
} from '../core/discovery/area';
import { previewCsv, validateAndMapCsvRows } from '../core/discovery/csv';
import { newUlid, nowIsoUtc } from '../core/ids';
import { normalizeEmailAddress } from '../core/contacts/normalize';
import { normalizeWebsiteUrl } from '../core/webintel/url';
import { COLLECTOR_VERSION, SOURCE_RANK } from '../core/webintel/types';
import { inspectParquetSchema } from '../db/duckdb';
import type { JobRepository } from '../db/job-repo';
import type { AreaCacheRepository } from '../db/repo/area-cache-repo';
import type { BusinessRepository } from '../db/repo/business-repo';
import type { CampaignRepository } from '../db/repo/campaign-repo';
import type { CategoryRepository } from '../db/repo/category-repo';
import type { SearchPresetRepository } from '../db/repo/preset-repo';
import type { ContactPointRepository } from '../db/repo/contact-repo';
import type { DiscoveryRepository } from '../db/repo/discovery-repo';
import type { EvidenceRepository } from '../db/repo/evidence-repo';
import type { ExtractRepository } from '../db/repo/extract-repo';
import type { FactRepository } from '../db/repo/fact-repo';
import type { IntelQueryRepository } from '../db/repo/intel-query-repo';
import type { MergeRepository } from '../db/repo/merge-repo';
import type { OpportunityRepository } from '../db/repo/opportunity-repo';
import type { PlaybookRepository } from '../db/repo/playbook-repo';
import type { QuotaRepository } from '../db/repo/quota-repo';
import type { ResearchBundleRepository } from '../db/repo/research-bundle-repo';
import type { ScoreRepository } from '../db/repo/score-repo';
import type { ServiceRepository } from '../db/repo/service-repo';
import type { SettingRepository } from '../db/repo/setting-repo';
import type { TemplateRepository } from '../db/repo/template-repo';
import type { AuditRepository } from '../db/repo/audit-repo';
import type { AutoSendRepository } from '../db/repo/autosend-repo';
import type { CrmRepository } from '../db/repo/crm-repo';
import type { DraftRepository } from '../db/repo/draft-repo';
import type { InsightsRepository } from '../db/repo/insights-repo';
import type { HomeRepository } from '../db/repo/home-repo';
import type { OutreachRepository } from '../db/repo/outreach-repo';
import type { ReminderRepository } from '../db/repo/reminder-repo';
import type { SuppressionRepository } from '../db/repo/suppression-repo';
import type { WebsiteRepository } from '../db/repo/website-repo';
import type { DailyRunRepository } from '../db/repo/daily-run-repo';
import type { FollowUpRepository } from '../db/repo/followup-repo';
import type { LearningRepository } from '../db/repo/learning-repo';
import type { MarketRepository } from '../db/repo/market-repo';
import type { Phase7EvidenceRepository } from '../db/repo/phase7-evidence-repo';
import type { ReplyRepository } from '../db/repo/reply-repo';
import type { ScheduledSendRepository } from '../db/repo/scheduled-send-repo';
import { resolveCountryPolicyTier } from '../core/compliance/countries';
import { DEFAULT_GROQ_MODEL, SUPPORTED_GROQ_MODELS } from '../core/ai';
import { IPC_CHANNELS, parseQuickLookupInput } from '../shared/ipc-contract';
import {
  parseAddManualNoteInput,
  parseAddSuppressionInput,
  parseAiSettingsUpdateInput,
  parseGroqSettingsUpdateInput,
  parseAreaResolveInput,
  parseCampaignIdInput,
  parseCategoryCodeInput,
  parseConfirmCsvImportInput,
  parseConfirmMergeInput,
  parseConfirmSendDraftInput,
  parseContactDecisionInput,
  parseCreateCampaignFromTemplateInput,
  parseCreateCampaignInput,
  parseCreateServiceInput,
  parseCreateTemplateInput,
  parseCrmAddNoteInput,
  parseCrmCancelReminderInput,
  parseCrmCompleteReminderInput,
  parseCrmCreateReminderInput,
  parseCrmGetTimelineInput,
  parseCrmRescheduleReminderInput,
  parseCrmTransitionStageInput,
  parseDuplicateCampaignInput,
  parseDuplicateTemplateInput,
  parseEnqueueDummyInput,
  parseExportProspectsInput,
  parseFactDecisionInput,
  parseGenerateBatchDraftsInput,
  parseGenerateBusinessDraftInput,
  parseGetBusinessIntelBundleInput,
  parseGmailConfigConnectInput,
  parseGovernorSettingsInput,
  parseIdInput,
  parseInsightsDashboardInput,
  parseListBusinessesInput,
  parseListJobsInput,
  parseListMergeCandidatesInput,
  parseListOutboxInput,
  parseListProspectsInput,
  parseListResearchSummariesInput,
  parseManualBusinessInput,
  parseOutreachLimitsUpdateInput,
  parseRefreshRemoteExtractInput,
  parseRegisterLocalExtractInput,
  parseRejectMergeCandidateInput,
  parseRemoveSuppressionInput,
  parseRequestSendConfirmationInput,
  parseResearchBusinessInput,
  parseReverseMergeInput,
  parseRunBusinessIntelInput,
  parseRunCampaignIntelInput,
  parseSaveManualAreaInput,
  parseSetClaimDecisionInput,
  parseSetServiceActiveInput,
  parseStartCampaignResearchInput,
  parseUpdateCampaignInput,
  parseUpdateDraftContentInput,
  parseUpdatePlaybookInput,
  parseUpdateProfileInput,
  parseUpdateServiceInput,
  parseUpdateTemplateInput,
  parseValidateCsvMappingInput,
  parseValidatePlaybookInput,
  parseWebsiteOverrideInput,
  parseAuthorizeScheduledSendInput,
  parseCountryCompliancePolicyUpdateInput,
  parseDailyLeadDropConfigUpdateInput,
  parseDailyRunTriggerInput,
  parseGrantCountryLeadExceptionInput,
  parseListScheduledSendsInput,
  parseMarketCellCreateInput,
  parseMarketCellDeleteInput,
  parseMarketCellReorderInput,
  parseMarketCellToggleInput,
  parseRevokeCountryLeadExceptionInput,
  parseScheduledSendCancelInput,
  parseSetBusinessLegalVerificationInput,
  parseDeleteScreenshotArtifactInput,
  parseExportMiniAuditPdfInput,
  parseGenerateMultichannelDraftInput,
  parseGeneratePreviewMockupInput,
  parseMarkMockupReviewedInput,
  parseOllamaSettingsUpdateInput,
  parsePsiSettingsUpdateInput,
  parseReadArtifactDataUrlInput,
  parseRunJsRenderForBusinessInput,
  parseRunPsiForBusinessInput,
  parseUpdateLocalMultichannelDraftInput,
  parseConfirmRestoreBackupInput,
  parseCorrectManualReplyInput,
  parseDecideWeightSuggestionInput,
  parseExecuteRetentionSweepInput,
  parseExecuteSingleDeletionInput,
  parseLearningCampaignFilterInput,
  parseRecordManualReplyInput,
  parseOpenExternalWaMeInput,
  parseQuickAddPresetServicesInput,
  parseCreateCustomCategoryInput,
  parseFindOrCreateNicheInput,
  parseSetSourceEnabledInput,
  parseNlSearchInput,
  parseDirectUrlIntakeInput,
  parseSaveSearchPresetInput,
  parseSetGlobalSendingPausedInput,
  parseSetGmailReadonlyOptInInput,
  parseAuthorizeAutoSendInput,
  parseSaveFollowUpSequenceInput,
} from '../shared/ipc-validation';
import { ProfileSettingsSchema, type AppStatus, type CategoryLoadResult, type PlaybookLoadError } from '../shared/schemas';
import type {
  DraftProgressEvent,
  ExportProgressEvent,
  OllamaSettingsStatusDto,
  ResearchProgressEvent,
  ScoringProgressEvent,
} from '../shared/types';
import { GlobalRateGovernor } from '../worker/governor';
import type { MainDraftRunner } from './ai/draft-runner';
import { GeminiApiClient } from './ai/gemini-client';
import { GroqApiClient } from './ai/groq-client';
import { OllamaClient } from './ai/ollama-client';
import type { CatalogDataLoader } from './data-loader';
import type { MainMiniAuditPdfExporter } from './export/audit-pdf';
import type { MainExporter } from './export/exporter';
import { revokeGmailToken, runLoopbackGmailOAuth } from './gmail/oauth';
import type { MainGmailSender } from './gmail/send';
import type { MainAutoSendExecutor } from './outreach/autosend-executor';
import type { MainSecretVault } from './gmail/token-store';
import { getAutoUpdatePolicy } from './hardening/auto-update';
import type { MainBackupService } from './hardening/backup-service';
import type { MainRetentionService } from './hardening/retention-service';
import type { MainRenderWindowManager } from './render-window';
import type { DailyLeadDropCoordinator } from './scheduler/daily-coordinator';
import type { WindowsTaskScheduler } from './scheduler/task-scheduler';
import { MainPsiService } from './webintel/psi-service';
import { validateSafeWaMeExternalUrl } from './security';
import type { WorkerHost } from './worker-host';

export interface IpcDependencies {
  jobRepo: JobRepository;
  serviceRepo: ServiceRepository;
  playbookRepo: PlaybookRepository;
  campaignRepo: CampaignRepository;
  templateRepo: TemplateRepository;
  settingRepo: SettingRepository;
  areaCacheRepo: AreaCacheRepository;
  businessRepo: BusinessRepository;
  mergeRepo: MergeRepository;
  discoveryRepo: DiscoveryRepository;
  extractRepo: ExtractRepository;
  quotaRepo: QuotaRepository;
  evidenceRepo: EvidenceRepository;
  websiteRepo: WebsiteRepository;
  contactRepo: ContactPointRepository;
  factRepo: FactRepository;
  researchBundleRepo: ResearchBundleRepository;
  opportunityRepo: OpportunityRepository;
  scoreRepo: ScoreRepository;
  intelQueryRepo: IntelQueryRepository;
  auditRepo: AuditRepository;
  draftRepo: DraftRepository;
  outreachRepo: OutreachRepository;
  suppressionRepo: SuppressionRepository;
  crmRepo: CrmRepository;
  reminderRepo: ReminderRepository;
  insightsRepo: InsightsRepository;
  homeRepo: HomeRepository;
  marketRepo: MarketRepository;
  dailyRepo: DailyRunRepository;
  scheduledSendRepo: ScheduledSendRepository;
  phase7Repo: Phase7EvidenceRepository;
  categoryRepo: CategoryRepository;
  presetRepo: SearchPresetRepository;
  autoSendRepo: AutoSendRepository;
  followupRepo: FollowUpRepository;
  autoSendExecutor: MainAutoSendExecutor;
  replyRepo: ReplyRepository;
  learningRepo: LearningRepository;
  backupService: MainBackupService;
  retentionService: MainRetentionService;
  psiService: MainPsiService;
  renderManager: MainRenderWindowManager;
  auditPdfExporter: MainMiniAuditPdfExporter;
  taskScheduler: WindowsTaskScheduler;
  dailyCoordinator: DailyLeadDropCoordinator;
  exporter: MainExporter;
  secretVault: MainSecretVault;
  draftRunner: MainDraftRunner;
  gmailSender: MainGmailSender;
  dataLoader: CatalogDataLoader;
  workerHost: WorkerHost;
  logger: Logger;
  dbPath: string;
  extractsDir: string;
  artifactsDir: string;
  isHeavyJobActive: () => boolean;
  notify?: (title: string, body: string) => void;
  appliedMigrations: string[];
  getStartupMs: () => number;
  broadcastStatus: () => void;
  broadcastDiscoveryProgress: (payload: { campaignId: string; runId: string }) => void;
  broadcastResearchProgress: (payload: ResearchProgressEvent) => void;
  broadcastScoringProgress: (payload: ScoringProgressEvent) => void;
  broadcastDraftProgress: (payload: DraftProgressEvent) => void;
  broadcastExportProgress: (payload: ExportProgressEvent) => void;
}

const BYTES_PER_MB = 1024 * 1024;
const MAX_CSV_BYTES = 20 * 1024 * 1024;

interface CsvSession {
  fileName: string;
  rawText: string;
}

const csvImportSessions = new Map<string, CsvSession>();

function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message
      .replace(/[A-Za-z]:\\[^\s'"]+/g, '[path]')
      .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted-key]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');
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

async function handleSafelyAsync<T>(
  logger: Logger,
  action: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const cleanMessage = sanitizeErrorMessage(err);
    logger.warn({ action, error: cleanMessage }, 'IPC async request failed');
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
  const mainGovernor = new GlobalRateGovernor({
    quotaRepo: deps.quotaRepo,
    logger: deps.logger,
  });

  // Phase 0 ------------------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.APP_GET_STATUS, () => buildAppStatus(deps));

  ipcMain.handle(IPC_CHANNELS.APP_OPEN_EXTERNAL_WAME, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'app.openExternalWaMe', async () => {
      const input = parseOpenExternalWaMeInput(rawInput);
      const safeUrl = validateSafeWaMeExternalUrl(input.url);
      await shell.openExternal(safeUrl);
      return { opened: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.HOME_GET_SUMMARY, () =>
    handleSafely(deps.logger, 'home.getSummary', () => deps.homeRepo.getSummary()),
  );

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

  ipcMain.handle(IPC_CHANNELS.SERVICES_QUICK_ADD_PRESETS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'services.quickAddPresets', () => {
      const input = parseQuickAddPresetServicesInput(rawInput);
      return deps.serviceRepo.quickAddPresets(input.presetCodes);
    }),
  );

  // Phase 1: Categories & Playbooks (merged static + SQLite custom categories)
  const loadCombinedCategories = (): CategoryLoadResult => {
    const base = deps.dataLoader.loadCategories();
    const byCode = new Map(base.categories.map((c) => [c.code, c]));
    try {
      for (const ext of deps.categoryRepo.listAll()) {
        byCode.set(ext.code, {
          code: ext.code,
          name: ext.name,
          description: ext.description,
          active: ext.active,
          osmTags: ext.osmTags,
        });
      }
    } catch {
      // Fallback to static bundle if category table unavailable
    }
    return {
      categories: Array.from(byCode.values()),
      errors: base.errors,
    };
  };

  ipcMain.handle(IPC_CHANNELS.CATALOG_LIST_CATEGORIES, () =>
    handleSafely(deps.logger, 'catalog.listCategories', () => loadCombinedCategories()),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_LIST_EXTENDED_CATEGORIES, () =>
    handleSafely(deps.logger, 'catalog.listExtendedCategories', () => deps.categoryRepo.listAll()),
  );

  ipcMain.handle(IPC_CHANNELS.CATEGORIES_CREATE_CUSTOM, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.createCustomCategory', () => {
      const input = parseCreateCustomCategoryInput(rawInput);
      const created = deps.categoryRepo.createCustomCategory(input);
      deps.playbookRepo.seedDefaultsIfMissing([
        buildDefaultPlaybookForCustomCategory({
          categoryCode: created.code,
          categoryName: created.name,
        }),
      ]);
      return created;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATEGORIES_FIND_OR_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'catalog.findOrCreateNiche', () => {
      const input = parseFindOrCreateNicheInput(rawInput);
      const resolved = deps.categoryRepo.findOrCreateCustomNiche(input.phrase);
      deps.playbookRepo.seedDefaultsIfMissing([
        buildDefaultPlaybookForCustomCategory({
          categoryCode: resolved.code,
          categoryName: resolved.name,
        }),
      ]);
      return resolved;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CATALOG_LIST_PLAYBOOKS, () =>
    handleSafely(deps.logger, 'catalog.listPlaybooks', () => {
      const categoriesResult = loadCombinedCategories();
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
      const categoriesResult = loadCombinedCategories();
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
      const categoriesResult = loadCombinedCategories();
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
      const categoriesResult = loadCombinedCategories();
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
      const categoriesResult = loadCombinedCategories();
      if (categoriesResult.errors.length > 0) {
        throw new Error(categoriesResult.errors.join('; '));
      }
      const services = deps.serviceRepo.list();
      const matchedCat = categoriesResult.categories.find((c) => c.code === categoryCode);
      let defaultRules;
      try {
        defaultRules = deps.dataLoader.loadDefaultPlaybookForCategory(categoryCode, services);
      } catch {
        defaultRules = buildDefaultPlaybookForCustomCategory({
          categoryCode,
          categoryName: matchedCat?.name ?? categoryCode,
        });
      }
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
      const categories = loadCombinedCategories().categories;
      const services = deps.serviceRepo.list();
      // Ensure every category used by the campaign has a playbook row before creating campaign
      const ensureDefaults = input.config.categoryCodes
        .map((code) => categories.find((c) => c.code === code))
        .filter((cat): cat is NonNullable<typeof cat> => Boolean(cat))
        .map((cat) =>
          buildDefaultPlaybookForCustomCategory({ categoryCode: cat.code, categoryName: cat.name }),
        );
      if (ensureDefaults.length > 0) {
        deps.playbookRepo.seedDefaultsIfMissing(ensureDefaults);
      }
      const playbooks = deps.playbookRepo.list(categories, services);
      return deps.campaignRepo.create(input, categories, playbooks, services);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CAMPAIGNS_UPDATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'campaigns.update', () => {
      const input = parseUpdateCampaignInput(rawInput);
      const categories = loadCombinedCategories().categories;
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
      const categories = loadCombinedCategories().categories;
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

  // Phase 2: Discovery & Monitor ---------------------------------------------
  ipcMain.handle(IPC_CHANNELS.DISCOVERY_START, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.start', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.start');
      const campaign = deps.campaignRepo.getById(campaignId);
      if (!campaign) {
        throw new Error(`Campaign "${campaignId}" not found`);
      }
      if (campaign.config.locations.length !== 1) {
        throw new Error(
          `MVP discovery supports 1 city per campaign (selected ${campaign.config.locations.length}).`,
        );
      }
      if (campaign.config.categoryCodes.length < 1 || campaign.config.categoryCodes.length > 3) {
        throw new Error(
          `MVP discovery supports 1–3 categories per campaign (selected ${campaign.config.categoryCodes.length}).`,
        );
      }

      const activeRun = deps.discoveryRepo.getActiveRun();
      if (activeRun && activeRun.campaignId !== campaignId) {
        throw new Error(
          'Another campaign discovery run is currently active. Pause or cancel it before starting a second campaign.',
        );
      }

      const run = deps.discoveryRepo.createRun(campaignId, null);
      const job = deps.jobRepo.enqueueJob('campaign_discovery', {
        campaignId,
        runId: run.id,
      });
      const updated = deps.discoveryRepo.updateRun(run.id, { jobId: job.id, state: 'queued' });
      deps.discoveryRepo.appendEvent(campaignId, 'info', 'validate', 'Discovery job queued.');
      deps.workerHost.wake();
      deps.broadcastDiscoveryProgress({ campaignId, runId: updated.id });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DISCOVERY_PAUSE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.pause', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.pause');
      const run = deps.discoveryRepo.getLatestRunForCampaign(campaignId);
      if (!run) {
        throw new Error('No discovery run found for this campaign');
      }
      if (run.jobId) {
        deps.jobRepo.cancelJob(run.jobId, 'Paused by user');
      }
      const updated = deps.discoveryRepo.updateRun(run.id, { state: 'paused' });
      deps.discoveryRepo.appendEvent(
        campaignId,
        'info',
        updated.currentStage,
        'Discovery paused by user; checkpoint preserved.',
      );
      deps.broadcastDiscoveryProgress({ campaignId, runId: updated.id });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DISCOVERY_RESUME, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.resume', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.resume');
      const run = deps.discoveryRepo.getLatestRunForCampaign(campaignId);
      if (!run) {
        throw new Error('No discovery run found to resume');
      }
      if (run.state === 'completed') {
        return run;
      }
      const activeRun = deps.discoveryRepo.getActiveRun();
      if (activeRun && activeRun.campaignId !== campaignId) {
        throw new Error('Another discovery run is active; pause or cancel it first.');
      }

      const job = deps.jobRepo.enqueueJob('campaign_discovery', {
        campaignId,
        runId: run.id,
      });
      const updated = deps.discoveryRepo.updateRun(run.id, {
        jobId: job.id,
        state: 'queued',
        lastError: null,
      });
      deps.discoveryRepo.appendEvent(
        campaignId,
        'info',
        updated.currentStage,
        `Resumed discovery from stage "${updated.currentStage}".`,
      );
      deps.workerHost.wake();
      deps.broadcastDiscoveryProgress({ campaignId, runId: updated.id });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DISCOVERY_CANCEL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.cancel', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.cancel');
      const run = deps.discoveryRepo.getLatestRunForCampaign(campaignId);
      if (!run) {
        throw new Error('No discovery run found for this campaign');
      }
      if (run.jobId) {
        deps.jobRepo.cancelJob(run.jobId, 'Cancelled by user');
      }
      const updated = deps.discoveryRepo.updateRun(run.id, { state: 'cancelled' });
      deps.discoveryRepo.appendEvent(
        campaignId,
        'warn',
        updated.currentStage,
        'Discovery cancelled by user.',
      );
      deps.broadcastDiscoveryProgress({ campaignId, runId: updated.id });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DISCOVERY_RETRY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.retry', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.retry');
      const run = deps.discoveryRepo.getLatestRunForCampaign(campaignId);
      if (!run) {
        throw new Error('No discovery run found to retry');
      }
      const job = deps.jobRepo.enqueueJob('campaign_discovery', {
        campaignId,
        runId: run.id,
      });
      const updated = deps.discoveryRepo.updateRun(run.id, {
        jobId: job.id,
        state: 'queued',
        lastError: null,
      });
      deps.discoveryRepo.appendEvent(
        campaignId,
        'info',
        updated.currentStage,
        `Retrying failed discovery from checkpoint "${updated.currentStage}".`,
      );
      deps.workerHost.wake();
      deps.broadcastDiscoveryProgress({ campaignId, runId: updated.id });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DISCOVERY_GET_STATUS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'discovery.getStatus', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'discovery.getStatus');
      return {
        run: deps.discoveryRepo.getLatestRunForCampaign(campaignId),
        events: deps.discoveryRepo.listRecentEvents(campaignId, 50),
      };
    }),
  );

  // Phase 2: Imports (CSV + Manual) ------------------------------------------
  ipcMain.handle(IPC_CHANNELS.IMPORTS_SELECT_CSV, () =>
    handleSafelyAsync(deps.logger, 'imports.selectCsvFile', async () => {
      const result = await dialog.showOpenDialog({
        title: 'Select Business CSV File',
        properties: ['openFile'],
        filters: [{ name: 'CSV Files', extensions: ['csv'] }],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { cancelled: true };
      }

      const filePath = result.filePaths[0]!;
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_CSV_BYTES) {
        throw new Error('CSV file exceeds 20 MB limit; split into smaller batches.');
      }

      const rawText = fs.readFileSync(filePath, 'utf8');
      const fileName = path.basename(filePath);
      const preview = previewCsv(rawText, 10);

      // Keep at most 3 pending preview sessions in memory
      if (csvImportSessions.size >= 3) {
        const oldestKey = csvImportSessions.keys().next().value;
        if (oldestKey) csvImportSessions.delete(oldestKey);
      }

      const sessionId = newUlid();
      csvImportSessions.set(sessionId, { fileName, rawText });

      return {
        cancelled: false,
        sessionId,
        fileName,
        headers: preview.headers,
        previewRows: preview.previewRows,
        totalEstimatedRows: preview.totalEstimatedRows,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.IMPORTS_VALIDATE_CSV, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'imports.validateCsvMapping', () => {
      const input = parseValidateCsvMappingInput(rawInput);
      const session = csvImportSessions.get(input.sessionId);
      if (!session) {
        throw new Error('CSV import session expired; select the CSV file again.');
      }
      const evaluation = validateAndMapCsvRows(session.rawText, input.mapping, {
        fileName: session.fileName,
        defaultCategoryCode: input.defaultCategoryCode,
        defaultCountryCode: input.defaultCountryCode,
        attribution: input.attribution,
      });
      return {
        totalRows: evaluation.totalRows,
        validCount: evaluation.validCandidates.length,
        rowErrors: evaluation.rowErrors.slice(0, 100),
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.IMPORTS_CONFIRM_CSV, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'imports.confirmCsvImport', () => {
      const input = parseConfirmCsvImportInput(rawInput);
      const session = csvImportSessions.get(input.sessionId);
      if (!session) {
        throw new Error('CSV import session expired; select the CSV file again.');
      }
      const evaluation = validateAndMapCsvRows(session.rawText, input.mapping, {
        fileName: session.fileName,
        defaultCategoryCode: input.defaultCategoryCode,
        defaultCountryCode: input.defaultCountryCode,
        attribution: input.attribution,
      });

      const denylist = deps.dataLoader.loadDenylistDomains();
      const stats = deps.businessRepo.ingestCandidatesBatch(evaluation.validCandidates, {
        campaignId: input.campaignId ?? null,
        denylistDomains: denylist,
        fallbackCountryCode: input.defaultCountryCode,
      });
      csvImportSessions.delete(input.sessionId);
      return {
        ...stats,
        skipped: stats.skipped + evaluation.rowErrors.length,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.IMPORTS_MANUAL_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'imports.manualCreate', () => {
      const input = parseManualBusinessInput(rawInput);
      const denylist = deps.dataLoader.loadDenylistDomains();
      const countryCode =
        input.country && input.country.trim().length === 2
          ? input.country.trim().toUpperCase()
          : null;

      const stats = deps.businessRepo.ingestCandidatesBatch(
        [
          {
            sourceCode: 'manual',
            sourceRef: `manual:${newUlid()}`,
            recordLicence: 'user_provided',
            displayName: input.displayName,
            categoryCode: input.categoryCode,
            lat: input.lat ?? null,
            lon: input.lon ?? null,
            address: {
              ...(input.address ? { freeform: input.address } : {}),
              ...(input.city ? { locality: input.city } : {}),
              ...(input.state ? { region: input.state } : {}),
              ...(input.country ? { countryCode: countryCode ?? input.country } : {}),
            },
            city: input.city ?? null,
            state: input.state ?? null,
            countryCode,
            phoneRaw: input.phone ?? null,
            websiteRaw: input.website ?? null,
            emailRaw: input.email ?? null,
            notes: input.notes ?? null,
            rawPayload: input,
          },
        ],
        {
          campaignId: input.campaignId ?? null,
          denylistDomains: denylist,
          fallbackCountryCode: countryCode,
        },
      );

      if (input.email) {
        const normalizedEmail = normalizeEmailAddress(input.email);
        if (normalizedEmail.valid && normalizedEmail.emailNorm) {
          const emailLower = input.email.trim().toLowerCase();
          const nameLower = input.displayName.trim().toLowerCase();
          const matchingBusiness =
            deps.businessRepo
              .listBusinesses({ sourceCode: 'manual', search: input.displayName.trim(), limit: 20 })
              .find(
                (b) =>
                  b.displayName.trim().toLowerCase() === nameLower ||
                  b.emailRaw?.trim().toLowerCase() === emailLower,
              ) ??
            deps.businessRepo
              .listBusinesses({ sourceCode: 'manual', limit: 20 })
              .find((b) => b.emailRaw?.trim().toLowerCase() === emailLower);

          if (matchingBusiness) {
            deps.contactRepo.upsertContact({
              businessId: matchingBusiness.id,
              type: 'email',
              value: normalizedEmail.email,
              valueNorm: normalizedEmail.emailNorm,
              verificationLevel: 'syntax_valid',
              sourceUrl: 'manual_input',
            });
          }
        }
      }

      return stats;
    }),
  );

  // Phase 2: Businesses & Entities -------------------------------------------
  ipcMain.handle(IPC_CHANNELS.BUSINESSES_LIST, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'businesses.list', () => {
      const filters = parseListBusinessesInput(rawInput);
      return deps.businessRepo.listBusinesses(filters);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.BUSINESSES_GET_DETAILS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'businesses.getDetails', () => {
      const { id } = parseIdInput(rawInput, 'businesses.getDetails');
      const details = deps.businessRepo.getBusinessDetails(id);
      if (!details) {
        throw new Error(`Business "${id}" not found`);
      }
      return details;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.ENTITIES_LIST_MERGE_CANDIDATES, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'entities.listMergeCandidates', () => {
      const { status } = parseListMergeCandidatesInput(rawInput);
      return deps.mergeRepo.listCandidates(status);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.ENTITIES_CONFIRM_MERGE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'entities.confirmMerge', () => {
      const input = parseConfirmMergeInput(rawInput);
      deps.mergeRepo.confirmMerge({
        mergeCandidateId: input.mergeCandidateId,
        winnerBusinessId: input.winnerBusinessId,
        loserBusinessId: input.loserBusinessId,
      });
      return { merged: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.ENTITIES_REJECT_CANDIDATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'entities.rejectCandidate', () => {
      const { mergeCandidateId } = parseRejectMergeCandidateInput(rawInput);
      deps.mergeRepo.rejectCandidate(mergeCandidateId);
      return { rejected: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.ENTITIES_REVERSE_MERGE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'entities.reverseMerge', () => {
      const { loserBusinessId } = parseReverseMergeInput(rawInput);
      deps.mergeRepo.reverseMerge(loserBusinessId);
      return { reversed: true };
    }),
  );

  // Phase 2: Areas, Extracts & Governor --------------------------------------
  ipcMain.handle(IPC_CHANNELS.AREAS_GET_CACHED, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'areas.getCached', () => {
      const input = parseAreaResolveInput(rawInput);
      return deps.areaCacheRepo.getByQueryKey(normalizeAreaQueryKey(input));
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AREAS_RESOLVE, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'areas.resolve', async () => {
      const input = parseAreaResolveInput(rawInput);
      const queryKey = normalizeAreaQueryKey(input);
      const cached = deps.areaCacheRepo.getByQueryKey(queryKey);
      if (cached) {
        return { fromCache: true, ambiguous: false, matches: [cached] };
      }

      const params = buildNominatimSearchParams(input);
      const rawJson = await mainGovernor.requestJson<unknown>({
        service: 'nominatim',
        url: `https://nominatim.openstreetmap.org/search?${params.toString()}`,
        requireContactEmail: true,
      });

      const parsed = parseNominatimResponse(rawJson, queryKey);
      if (parsed.matches.length === 1 && !parsed.ambiguous) {
        deps.areaCacheRepo.saveArea(parsed.matches[0]!);
      }
      return {
        fromCache: false,
        ambiguous: parsed.ambiguous,
        matches: parsed.matches,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AREAS_SAVE_MANUAL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'areas.saveManual', () => {
      const input = parseSaveManualAreaInput(rawInput);
      const bbox = parseManualBoundingBox({
        minLon: input.minLon,
        minLat: input.minLat,
        maxLon: input.maxLon,
        maxLat: input.maxLat,
      });
      return deps.areaCacheRepo.saveArea({
        queryKey: normalizeAreaQueryKey(input),
        displayName: input.displayName,
        osmRelationId: null,
        countryCode: input.country.length === 2 ? input.country.toUpperCase() : null,
        bbox,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.EXTRACTS_LIST, () =>
    handleSafely(deps.logger, 'extracts.list', () => deps.extractRepo.listExtracts()),
  );

  ipcMain.handle(IPC_CHANNELS.EXTRACTS_REGISTER_LOCAL, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'extracts.registerLocal', async () => {
      const input = parseRegisterLocalExtractInput(rawInput);
      const selection = await dialog.showOpenDialog({
        title: 'Select Local Parquet Dataset Extract',
        properties: ['openFile'],
        filters: [{ name: 'Parquet Files', extensions: ['parquet'] }],
      });
      if (selection.canceled || selection.filePaths.length === 0) {
        return null;
      }

      const chosenPath = selection.filePaths[0]!;
      await inspectParquetSchema(chosenPath);

      const safeRegion = input.regionKey.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeRelease = input.releaseVersion.replace(/[^a-zA-Z0-9_.-]/g, '_');
      const destDir = path.join(deps.extractsDir, input.sourceCode, safeRelease);
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, `${safeRegion}.parquet`);
      fs.copyFileSync(chosenPath, destPath);
      const stat = fs.statSync(destPath);

      const record = deps.extractRepo.upsertExtractState({
        sourceCode: input.sourceCode,
        releaseVersion: input.releaseVersion,
        regionKey: input.regionKey,
        localPath: destPath,
        licenceMetadata: input.licenceMetadata,
        status: 'ready',
        fileSizeBytes: stat.size,
      });
      deps.extractRepo.evictOldExtracts(input.sourceCode, 3);
      return record;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.EXTRACTS_REFRESH_REMOTE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'extracts.refreshRemote', () => {
      const input = parseRefreshRemoteExtractInput(rawInput);
      const onBatteryPower = powerMonitor.isOnBatteryPower();
      if (onBatteryPower) {
        throw new Error('Plug in AC power before starting a remote Parquet extract refresh.');
      }

      const job = deps.jobRepo.enqueueJob('extract_refresh', {
        sourceCode: input.sourceCode,
        releaseVersion: input.releaseVersion,
        regionKey: input.regionKey,
        sourceParquetUrl: input.sourceParquetUrl,
        extractsDir: deps.extractsDir,
        licenceMetadata: input.licenceMetadata,
        bbox: input.bbox,
        onBatteryPower,
      });
      deps.workerHost.wake();
      deps.broadcastStatus();
      return job;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.GOVERNOR_GET_SETTINGS, () =>
    handleSafely(deps.logger, 'governor.getSettings', () =>
      deps.quotaRepo.getGovernorSettings(),
    ),
  );

  ipcMain.handle(IPC_CHANNELS.GOVERNOR_UPDATE_SETTINGS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'governor.updateSettings', () => {
      const input = parseGovernorSettingsInput(rawInput);
      return deps.quotaRepo.updateGovernorSettings(input);
    }),
  );

  // Phase 3: Website Intelligence, Contacts & Evidence ----------------------

  ipcMain.handle(IPC_CHANNELS.RESEARCH_START_CAMPAIGN, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.startCampaign', () => {
      const input = parseStartCampaignResearchInput(rawInput);
      const campaign = deps.campaignRepo.getById(input.campaignId);
      if (!campaign) {
        throw new Error(`Campaign ${input.campaignId} not found`);
      }

      const job = deps.jobRepo.enqueueJob('campaign_website_research', input);
      deps.workerHost.wake();
      deps.broadcastStatus();
      deps.broadcastResearchProgress({
        campaignId: input.campaignId,
        processed: 0,
        total: 0,
        status: 'queued',
        message: 'Queued campaign website research job',
      });
      return job;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_BUSINESS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.researchBusiness', () => {
      const input = parseResearchBusinessInput(rawInput);
      const existing = deps.businessRepo.getById(input.businessId);
      if (!existing) {
        throw new Error(`Business ${input.businessId} not found`);
      }

      const job = deps.jobRepo.enqueueJob('business_website_research', input);
      deps.workerHost.wake();
      deps.broadcastStatus();
      deps.broadcastResearchProgress({
        businessId: input.businessId,
        processed: 0,
        total: 1,
        status: 'queued',
      });
      return job;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_GET_BUSINESS_BUNDLE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.getBusinessBundle', () => {
      const { id } = parseIdInput(rawInput, 'research.getBusinessBundle');
      const denylist = deps.dataLoader.loadDenylistDomains();
      const bundle = deps.researchBundleRepo.getBusinessResearchBundle(id, denylist);
      if (!bundle) {
        throw new Error(`Business ${id} not found`);
      }
      return bundle;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_LIST_SUMMARIES, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.listSummaries', () => {
      const input = parseListResearchSummariesInput(rawInput);
      const denylist = deps.dataLoader.loadDenylistDomains();
      return deps.researchBundleRepo.listSummariesForBusinesses(input.businessIds, denylist);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.EVIDENCE_ADD_MANUAL_NOTE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.addManualNote', () => {
      const input = parseAddManualNoteInput(rawInput);
      const biz = deps.businessRepo.getById(input.businessId);
      if (!biz) {
        throw new Error(`Business ${input.businessId} not found`);
      }
      return deps.evidenceRepo.append({
        businessId: input.businessId,
        kind: 'manual_note',
        url: input.url ?? null,
        observedAt: nowIsoUtc(),
        value: {
          note: input.noteText,
          author: 'user',
        },
        collectorVersion: COLLECTOR_VERSION,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.FACT_SET_DECISION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.setFactDecision', () => {
      const input = parseFactDecisionInput(rawInput);
      const updated = deps.factRepo.applyHumanDecision(input.factId, input.decision);
      deps.jobRepo.enqueueJob(
        'opportunity.match',
        { businessId: updated.businessId },
        { dedupeKey: `opp:biz:${updated.businessId}` },
      );
      deps.jobRepo.enqueueJob(
        'scoring.run',
        { businessId: updated.businessId },
        { dedupeKey: `score:biz:${updated.businessId}:none` },
      );
      deps.workerHost.wake();
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.WEBSITE_SET_MANUAL_OVERRIDE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.setWebsiteOverride', () => {
      const input = parseWebsiteOverrideInput(rawInput);
      const biz = deps.businessRepo.getById(input.businessId);
      if (!biz) {
        throw new Error(`Business ${input.businessId} not found`);
      }
      const now = nowIsoUtc();
      const denylist = deps.dataLoader.loadDenylistDomains();

      if (input.mode === 'no_website') {
        const ev = deps.evidenceRepo.append({
          businessId: input.businessId,
          kind: 'manual_note',
          observedAt: now,
          value: {
            action: 'human_marked_no_website',
            note: 'User confirmed no official website in checked sources.',
          },
          collectorVersion: COLLECTOR_VERSION,
        });
        const noSiteFact = deps.factRepo.recordFact({
          businessId: input.businessId,
          key: 'no_website_found_in_checked_sources',
          value: true,
          evidenceIds: [ev.id],
          confirmedBy: 'human',
          sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
          status: 'verified',
        });
        deps.factRepo.recordFact({
          businessId: input.businessId,
          key: 'website_classification',
          value: 'NO_WEBSITE_FOUND',
          evidenceIds: [ev.id],
          confirmedBy: 'human',
          sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
          status: 'verified',
        });
        return { website: null, fact: noSiteFact };
      }

      const normalized = normalizeWebsiteUrl(input.url, denylist);
      if (!normalized || !normalized.registrableDomain) {
        throw new Error('Could not parse a valid public domain from that URL.');
      }
      if (normalized.isDenylisted) {
        throw new Error(
          `${normalized.hostname} is on the shared directory/social denylist and cannot be set as an official website.`,
        );
      }

      const ev = deps.evidenceRepo.append({
        businessId: input.businessId,
        kind: 'manual_note',
        url: normalized.normalizedUrl,
        observedAt: now,
        value: {
          action: 'human_set_official_website',
          url: normalized.normalizedUrl,
          domain: normalized.registrableDomain,
        },
        collectorVersion: COLLECTOR_VERSION,
      });

      const website = deps.websiteRepo.upsertObservation({
        businessId: input.businessId,
        url: normalized.normalizedUrl,
        domain: normalized.registrableDomain,
        sourceOrigin: 'human_entered',
        classification: 'CONFIRMED_OFFICIAL_WEBSITE',
        ownership: {
          rawScore: 100,
          clampedScore: 100,
          isDenylisted: false,
          isParked: false,
          rules: [
            {
              rule: 'osm_website_tag',
              points: 100,
              matched: true,
              detail: 'Explicitly confirmed by user',
            },
          ],
        },
        httpStatus: null,
        finalUrl: normalized.normalizedUrl,
        attemptCount: 0,
        lastTargetFailureAt: null,
        nextRecheckAt: null,
        lastCheckedAt: now,
      });

      deps.factRepo.recordFact({
        businessId: input.businessId,
        key: 'no_website_found_in_checked_sources',
        value: false,
        evidenceIds: [ev.id],
        confirmedBy: 'human',
        sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
        status: 'verified',
      });
      deps.factRepo.recordFact({
        businessId: input.businessId,
        key: 'website_classification',
        value: 'CONFIRMED_OFFICIAL_WEBSITE',
        evidenceIds: [ev.id],
        confirmedBy: 'human',
        sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
        status: 'verified',
      });
      const urlFact = deps.factRepo.recordFact({
        businessId: input.businessId,
        key: 'official_website_url',
        value: normalized.normalizedUrl,
        evidenceIds: [ev.id],
        confirmedBy: 'human',
        sourceRank: SOURCE_RANK.HUMAN_CONFIRMED,
        status: 'verified',
      });

      deps.jobRepo.enqueueJob(
        'opportunity.match',
        { businessId: input.businessId },
        { dedupeKey: `opp:biz:${input.businessId}` },
      );
      deps.jobRepo.enqueueJob(
        'scoring.run',
        { businessId: input.businessId },
        { dedupeKey: `score:biz:${input.businessId}:none` },
      );
      deps.workerHost.wake();

      return { website, fact: urlFact };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CONTACT_SET_DECISION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.setContactDecision', () => {
      const input = parseContactDecisionInput(rawInput);
      const updated = deps.contactRepo.applyHumanDecision(input.contactId, input.decision);
      deps.jobRepo.enqueueJob(
        'scoring.run',
        { businessId: updated.businessId },
        { dedupeKey: `score:biz:${updated.businessId}` },
      );
      deps.workerHost.wake();
      return updated;
    }),
  );

  // Phase 4: Opportunities & Deterministic Lead Scoring -----------------------

  ipcMain.handle(IPC_CHANNELS.INTEL_RUN_CAMPAIGN, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'intel.runCampaign', () => {
      const input = parseRunCampaignIntelInput(rawInput);
      const campaign = deps.campaignRepo.getById(input.campaignId);
      if (!campaign) {
        throw new Error(`Campaign ${input.campaignId} not found`);
      }

      const matchJob = deps.jobRepo.enqueueJob(
        'opportunity.match',
        { campaignId: input.campaignId, limit: input.limit },
        { dedupeKey: `opp:campaign:${input.campaignId}` },
      );
      const scoreJob = deps.jobRepo.enqueueJob(
        'scoring.run',
        { campaignId: input.campaignId, limit: input.limit },
        { dedupeKey: `score:campaign:${input.campaignId}` },
      );
      deps.workerHost.wake();
      deps.broadcastStatus();
      return { matchJob, scoreJob };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.INTEL_RUN_BUSINESS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'intel.runBusiness', () => {
      const input = parseRunBusinessIntelInput(rawInput);
      const biz = deps.businessRepo.getById(input.businessId);
      if (!biz) {
        throw new Error(`Business ${input.businessId} not found`);
      }

      const matchJob = deps.jobRepo.enqueueJob(
        'opportunity.match',
        { businessId: input.businessId, campaignId: input.campaignId ?? null },
        { dedupeKey: `opp:biz:${input.businessId}` },
      );
      const scoreJob = deps.jobRepo.enqueueJob(
        'scoring.run',
        { businessId: input.businessId, campaignId: input.campaignId ?? null },
        { dedupeKey: `score:biz:${input.businessId}:${input.campaignId ?? 'none'}` },
      );
      deps.workerHost.wake();
      deps.broadcastStatus();
      return { matchJob, scoreJob };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.INTEL_GET_BUSINESS_BUNDLE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'intel.getBusinessBundle', () => {
      const input = parseGetBusinessIntelBundleInput(rawInput);
      const biz = deps.businessRepo.getById(input.businessId);
      if (!biz) {
        throw new Error(`Business ${input.businessId} not found`);
      }
      return deps.intelQueryRepo.getBusinessIntelBundle(
        input.businessId,
        input.campaignId ?? null,
      );
    }),
  );

  ipcMain.handle(IPC_CHANNELS.PROSPECTS_LIST, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'intel.listProspects', () => {
      const filters = parseListProspectsInput(rawInput);
      return deps.intelQueryRepo.listProspects(filters);
    }),
  );

  // Phase 5: AI Outreach Drafts, Claim Approval, Suppression & Gmail --------

  const buildAiStatus = () => {
    const meta = deps.settingRepo.getAiSettingsMeta();
    return {
      provider: meta.provider,
      model: meta.model,
      hasApiKey: deps.secretVault.hasGeminiApiKey(),
      safeStorageAvailable: deps.secretVault.isAvailable(),
      lastTestStatus: meta.lastTestStatus,
      lastTestMessage: meta.lastTestMessage,
      lastTestedAt: meta.lastTestedAt,
    };
  };

  const buildGroqStatus = () => {
    const settings = deps.settingRepo.getGroqSettings();
    return {
      enabled: settings.enabled,
      model: settings.model || DEFAULT_GROQ_MODEL,
      supportedModels: SUPPORTED_GROQ_MODELS,
      hasApiKey: deps.secretVault.hasGroqApiKey(),
      safeStorageAvailable: deps.secretVault.isAvailable(),
      lastTestStatus: settings.lastTestStatus,
      lastTestMessage: settings.lastTestMessage,
      lastTestedAt: settings.lastTestedAt,
    };
  };

  const buildGmailStatus = () => {
    const meta = deps.settingRepo.getGmailMeta();
    const tokens = deps.secretVault.getGmailTokens();
    return {
      connected: Boolean(meta.connected && tokens),
      hasClientId: meta.clientId.trim().length > 0,
      hasClientSecret: deps.secretVault.hasGmailClientSecret(),
      clientId: meta.clientId,
      senderEmail: meta.senderEmail ?? deps.settingRepo.getProfile()?.email ?? null,
      scope: meta.scope,
      safeStorageAvailable: deps.secretVault.isAvailable(),
      needsReauth: meta.needsReauth,
      lastError: meta.lastError,
    };
  };

  ipcMain.handle(IPC_CHANNELS.AI_GET_STATUS, () =>
    handleSafely(deps.logger, 'ai.getStatus', () => buildAiStatus()),
  );

  ipcMain.handle(IPC_CHANNELS.AI_UPDATE_SETTINGS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'ai.updateSettings', () => {
      const input = parseAiSettingsUpdateInput(rawInput);
      if (input.clearApiKey) {
        deps.secretVault.clearGeminiApiKey();
      } else if (input.apiKey && input.apiKey.trim().length > 0) {
        deps.secretVault.setGeminiApiKey(input.apiKey);
      }

      deps.settingRepo.updateAiSettingsMeta({
        provider: input.provider,
        model: input.model,
        lastTestStatus: 'untested',
        lastTestMessage: null,
        lastTestedAt: null,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'ai.settings_updated',
        entity: 'setting',
        entityId: 'ai_provider_meta',
        after: {
          provider: input.provider,
          model: input.model,
          hasApiKey: deps.secretVault.hasGeminiApiKey(),
        },
      });
      return buildAiStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AI_TEST_CONNECTION, () =>
    handleSafelyAsync(deps.logger, 'ai.testConnection', async () => {
      const meta = deps.settingRepo.getAiSettingsMeta();
      const apiKey = deps.secretVault.getGeminiApiKey();
      if (!apiKey) {
        const updated = deps.settingRepo.updateAiSettingsMeta({
          lastTestStatus: 'error',
          lastTestMessage: 'No Gemini API key stored. Save a key or switch to Template Only mode.',
          lastTestedAt: nowIsoUtc(),
        });
        return {
          ...buildAiStatus(),
          ...updated,
        };
      }
      const client = new GeminiApiClient({ apiKey, model: meta.model });
      const check = await client.testConnection();
      deps.settingRepo.updateAiSettingsMeta({
        lastTestStatus: check.ok ? 'ok' : 'error',
        lastTestMessage: check.message,
        lastTestedAt: nowIsoUtc(),
      });
      return buildAiStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AI_GET_GROQ_STATUS, () =>
    handleSafely(deps.logger, 'ai.getGroqStatus', () => buildGroqStatus()),
  );

  ipcMain.handle(IPC_CHANNELS.AI_UPDATE_GROQ_SETTINGS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'ai.updateGroqSettings', () => {
      const input = parseGroqSettingsUpdateInput(rawInput);
      if (input.clearApiKey) {
        deps.secretVault.clearGroqApiKey();
      } else if (input.apiKey && input.apiKey.trim().length > 0) {
        deps.secretVault.setGroqApiKey(input.apiKey);
      }

      deps.settingRepo.updateGroqSettings({
        enabled: input.clearApiKey ? false : input.enabled,
        model: input.clearApiKey ? DEFAULT_GROQ_MODEL : input.model,
        lastTestStatus: 'untested',
        lastTestMessage: null,
        lastTestedAt: null,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'ai.groq_settings_updated',
        entity: 'setting',
        entityId: 'groq_settings',
        after: {
          enabled: input.clearApiKey ? false : input.enabled,
          model: input.clearApiKey ? DEFAULT_GROQ_MODEL : input.model,
          hasApiKey: deps.secretVault.hasGroqApiKey(),
        },
      });
      return buildGroqStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AI_TEST_GROQ_CONNECTION, () =>
    handleSafelyAsync(deps.logger, 'ai.testGroqConnection', async () => {
      const settings = deps.settingRepo.getGroqSettings();
      const apiKey = deps.secretVault.getGroqApiKey();
      if (!apiKey) {
        deps.settingRepo.updateGroqSettings({
          lastTestStatus: 'error',
          lastTestMessage: 'No Groq API key stored. Enter and save a Groq API key before testing.',
          lastTestedAt: nowIsoUtc(),
        });
        return buildGroqStatus();
      }
      const client = new GroqApiClient({
        apiKey,
        model: settings.model || DEFAULT_GROQ_MODEL,
      });
      const check = await client.testConnection();
      deps.settingRepo.updateGroqSettings({
        lastTestStatus: check.ok ? 'ok' : 'error',
        lastTestMessage: check.message,
        lastTestedAt: nowIsoUtc(),
      });
      return buildGroqStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.GMAIL_GET_STATUS, () =>
    handleSafely(deps.logger, 'gmail.getStatus', () => buildGmailStatus()),
  );

  ipcMain.handle(IPC_CHANNELS.GMAIL_CONNECT, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'gmail.connect', async () => {
      const input = parseGmailConfigConnectInput(rawInput);
      if (input.clientSecret && input.clientSecret.trim().length > 0) {
        deps.secretVault.setGmailClientSecret(input.clientSecret);
      }
      deps.settingRepo.updateGmailMeta({
        clientId: input.clientId.trim(),
        lastError: null,
      });

      const profile = deps.settingRepo.getProfile();
      try {
        const tokens = await runLoopbackGmailOAuth({
          config: {
            clientId: input.clientId.trim(),
            clientSecret: deps.secretVault.getGmailClientSecret(),
          },
          loginHint: profile?.email || null,
          includeReadonlyScope: deps.settingRepo.getGmailReadonlyOptIn(),
        });
        deps.secretVault.setGmailTokens(tokens);
        deps.settingRepo.updateGmailMeta({
          connected: true,
          clientId: input.clientId.trim(),
          senderEmail: profile?.email || null,
          scope: tokens.scope,
          needsReauth: false,
          lastError: null,
        });
        deps.auditRepo.record({
          actor: 'human',
          action: 'gmail.connected',
          entity: 'setting',
          entityId: 'gmail_meta',
          after: { scope: tokens.scope },
        });
      } catch (err) {
        const msg = sanitizeErrorMessage(err);
        deps.settingRepo.updateGmailMeta({
          connected: false,
          needsReauth: true,
          lastError: msg,
        });
        throw err;
      }

      return buildGmailStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.GMAIL_DISCONNECT, () =>
    handleSafelyAsync(deps.logger, 'gmail.disconnect', async () => {
      const tokens = deps.secretVault.getGmailTokens();
      if (tokens?.refreshToken) {
        await revokeGmailToken(tokens.refreshToken);
      } else if (tokens?.accessToken) {
        await revokeGmailToken(tokens.accessToken);
      }
      deps.secretVault.clearGmailCredentials();
      deps.settingRepo.updateGmailMeta({
        connected: false,
        senderEmail: null,
        scope: null,
        needsReauth: false,
        lastError: null,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'gmail.disconnected',
        entity: 'setting',
        entityId: 'gmail_meta',
      });
      return buildGmailStatus();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.OUTREACH_GET_LIMITS, () =>
    handleSafely(deps.logger, 'outreach.getLimits', () => {
      const cfg = deps.settingRepo.getOutreachLimitsConfig();
      return deps.outreachRepo.getSendLimitsStatus(cfg);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.OUTREACH_UPDATE_LIMITS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.updateLimits', () => {
      const input = parseOutreachLimitsUpdateInput(rawInput);
      const updated = deps.settingRepo.updateOutreachLimitsConfig(input);
      deps.auditRepo.record({
        actor: 'human',
        action: 'outreach.limits_updated',
        entity: 'setting',
        entityId: 'outreach_limits',
        after: updated,
      });
      return deps.outreachRepo.getSendLimitsStatus(updated);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_GENERATE_BUSINESS, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'drafts.generateBusiness', async () => {
      const input = parseGenerateBusinessDraftInput(rawInput);
      const summary = await deps.draftRunner.generateForBusiness(input, (evt) => {
        deps.broadcastDraftProgress(evt);
      });
      return {
        drafts: summary.drafts,
        cacheHits: summary.cacheHits,
        fallbackCount: summary.fallbackCount,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_GENERATE_BATCH, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'drafts.generateBatch', async () => {
      const input = parseGenerateBatchDraftsInput(rawInput);
      const summary = await deps.draftRunner.generateForCampaignBatch(input, (evt) => {
        deps.broadcastDraftProgress(evt);
      });
      return {
        drafts: summary.drafts,
        cacheHits: summary.cacheHits,
        fallbackCount: summary.fallbackCount,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_LIST_BUSINESS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.listBusiness', () => {
      const { id } = parseIdInput(rawInput, 'drafts.listBusiness');
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      return deps.draftRepo.listDraftsForBusiness(id, profile);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_LIST_OUTBOX, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.listOutbox', () => {
      const { tab } = parseListOutboxInput(rawInput);
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      return deps.draftRepo.listOutbox(tab, profile);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_GET_DETAILS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.getDetails', () => {
      const { id } = parseIdInput(rawInput, 'drafts.getDetails');
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      return deps.draftRepo.getOutboxRow(id, profile);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_UPDATE_CONTENT, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.updateContent', () => {
      const input = parseUpdateDraftContentInput(rawInput);
      const updated = deps.draftRepo.updateDraftContent(input);
      deps.auditRepo.record({
        actor: 'human',
        action: 'draft.edited',
        entity: 'draft',
        entityId: updated.id,
        after: { status: updated.status, contentHash: updated.contentHash },
      });
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      return deps.draftRepo.getOutboxRow(updated.id, profile)!;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_SET_CLAIM_DECISION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.setClaimDecision', () => {
      const input = parseSetClaimDecisionInput(rawInput);
      const result = deps.draftRepo.setClaimDecision(input);
      deps.auditRepo.record({
        actor: 'human',
        action: `draft_claim.${input.action}`,
        entity: 'draft_claim',
        entityId: input.claimId,
        after: { draftStatus: result.draft.status },
      });
      return result;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_APPROVE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.approve', () => {
      const { id } = parseIdInput(rawInput, 'drafts.approve');
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      const approved = deps.draftRepo.approveDraft(id, profile);
      deps.auditRepo.record({
        actor: 'human',
        action: 'draft.approved',
        entity: 'draft',
        entityId: approved.id,
        after: { approvedAt: approved.approvedAt, contentHash: approved.contentHash },
      });
      return deps.draftRepo.getOutboxRow(approved.id, profile)!;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_REJECT, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.reject', () => {
      const { id } = parseIdInput(rawInput, 'drafts.reject');
      const rejected = deps.draftRepo.rejectDraft(id);
      deps.auditRepo.record({
        actor: 'human',
        action: 'draft.rejected',
        entity: 'draft',
        entityId: rejected.id,
      });
      return rejected;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_REQUEST_SEND_CONFIRMATION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.requestSendConfirmation', () => {
      const { draftId } = parseRequestSendConfirmationInput(rawInput);
      return deps.gmailSender.requestSendConfirmation(draftId);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_CONFIRM_SEND, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'drafts.confirmSend', async () => {
      const input = parseConfirmSendDraftInput(rawInput);
      return deps.gmailSender.confirmAndSend(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SUPPRESSION_LIST, () =>
    handleSafely(deps.logger, 'suppression.list', () => deps.suppressionRepo.listAll()),
  );

  ipcMain.handle(IPC_CHANNELS.SUPPRESSION_ADD, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'suppression.add', () => {
      const input = parseAddSuppressionInput(rawInput);
      const record = deps.suppressionRepo.addSuppression(input);
      if (record.entityType === 'email') {
        const matchedBizIds = deps.businessRepo
          .listBusinesses()
          .filter((b) => b.emailRaw?.trim().toLowerCase() === record.valueNorm)
          .map((b) => b.id);
        for (const bizId of matchedBizIds) {
          deps.followupRepo.stopActiveEnrollmentsForBusiness(
            bizId,
            'stopped_unsubscribe',
            'Recipient email added to suppression list.',
          );
        }
      } else if (record.entityType === 'domain') {
        const matchedBizIds = deps.businessRepo
          .listBusinesses()
          .filter((b) => b.registrableDomain?.toLowerCase() === record.valueNorm)
          .map((b) => b.id);
        for (const bizId of matchedBizIds) {
          deps.followupRepo.stopActiveEnrollmentsForBusiness(
            bizId,
            'stopped_unsubscribe',
            'Business domain added to suppression list.',
          );
        }
      }
      deps.auditRepo.record({
        actor: 'human',
        action: 'suppression.added',
        entity: 'suppression',
        entityId: record.id,
        after: record,
      });
      return record;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SUPPRESSION_REMOVE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'suppression.remove', () => {
      const { id } = parseRemoveSuppressionInput(rawInput);
      const removed = deps.suppressionRepo.removeSuppression(id);
      if (removed) {
        deps.auditRepo.record({
          actor: 'human',
          action: 'suppression.removed',
          entity: 'suppression',
          entityId: id,
        });
      }
      return { removed };
    }),
  );

  // Phase 6: CRM Stage Machine, Activity Notes, Reminders, Insights & Export -

  ipcMain.handle(IPC_CHANNELS.CRM_GET_TIMELINE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.getTimeline', () => {
      const input = parseCrmGetTimelineInput(rawInput);
      return deps.crmRepo.getTimeline(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CRM_TRANSITION_STAGE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.transitionStage', () => {
      const input = parseCrmTransitionStageInput(rawInput);
      return deps.crmRepo.transitionStage({
        businessId: input.businessId,
        toStage: input.toStage,
        reason: input.reason ?? null,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CRM_ADD_NOTE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.addNote', () => {
      const input = parseCrmAddNoteInput(rawInput);
      return deps.crmRepo.addNote(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_LIST_TODAY, () =>
    handleSafely(deps.logger, 'reminders.listToday', () => deps.reminderRepo.listToday()),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_LIST_BUSINESS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'reminders.listBusiness', () => {
      const { id } = parseIdInput(rawInput, 'reminders.listBusiness');
      return deps.reminderRepo.listForBusiness(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'reminders.create', () => {
      const input = parseCrmCreateReminderInput(rawInput);
      return deps.reminderRepo.createReminder({
        businessId: input.businessId,
        dueAtIso: input.dueAtIso,
        note: input.note ?? null,
        clientRequestId: input.clientRequestId ?? null,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_COMPLETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'reminders.complete', () => {
      const { reminderId } = parseCrmCompleteReminderInput(rawInput);
      return deps.reminderRepo.completeReminder(reminderId);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_RESCHEDULE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'reminders.reschedule', () => {
      const input = parseCrmRescheduleReminderInput(rawInput);
      return deps.reminderRepo.rescheduleReminder({
        reminderId: input.reminderId,
        dueAtIso: input.dueAtIso,
        reason: input.reason ?? null,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.REMINDERS_CANCEL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'reminders.cancel', () => {
      const { reminderId } = parseCrmCancelReminderInput(rawInput);
      return deps.reminderRepo.cancelReminder(reminderId);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.INSIGHTS_GET_DASHBOARD, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'insights.getDashboard', () => {
      const input = parseInsightsDashboardInput(rawInput);
      return deps.insightsRepo.getDashboard(input.campaignId ?? null);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.EXPORTS_PROSPECTS, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'exports.exportProspects', async () => {
      const input = parseExportProspectsInput(rawInput);
      return deps.exporter.promptAndExport(input, (evt) => {
        deps.broadcastExportProgress(evt);
      });
    }),
  );

  // Phase 6b: Daily Lead Drop, Market Rotation, Compliance & Scheduled Send ---

  ipcMain.handle(IPC_CHANNELS.DAILY_GET_SUMMARY, () =>
    handleSafelyAsync(deps.logger, 'daily.getSummary', () =>
      deps.dailyCoordinator.getSummary(),
    ),
  );

  ipcMain.handle(IPC_CHANNELS.DAILY_UPDATE_CONFIG, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'daily.updateConfig', async () => {
      const input = parseDailyLeadDropConfigUpdateInput(rawInput);
      const before = deps.settingRepo.getDailyLeadDropConfig();
      const updated = deps.settingRepo.updateDailyLeadDropConfig(input);

      if (input.enabled !== undefined) {
        const osStatus = input.enabled
          ? await deps.taskScheduler.enableLoginTask()
          : await deps.taskScheduler.disableLoginTask();
        deps.settingRepo.updateDailyLeadDropConfig({
          configuredExePath: osStatus.currentExePath,
          lastSchedulerStatus: osStatus.registered ? 'registered' : 'disabled',
          lastSchedulerError: osStatus.error,
          lastSchedulerCheckedAt: nowIsoUtc(),
        });
      }

      deps.auditRepo.record({
        actor: 'human',
        action: 'daily_lead_drop_config_updated',
        entity: 'setting',
        entityId: 'daily_lead_drop_config',
        before,
        after: updated,
      });

      return deps.dailyCoordinator.getSummary();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DAILY_TRIGGER_NOW, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'daily.triggerNow', async () => {
      const input = parseDailyRunTriggerInput(rawInput);
      return deps.dailyCoordinator.triggerCycle({
        triggerSource: 'manual',
        allowRetryFailedOrPartial: input.allowRetryFailedOrPartial,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DAILY_REPAIR_SCHEDULER, () =>
    handleSafelyAsync(deps.logger, 'daily.repairScheduler', async () => {
      const config = deps.settingRepo.getDailyLeadDropConfig();
      const status = config.enabled
        ? await deps.taskScheduler.enableLoginTask()
        : await deps.taskScheduler.disableLoginTask();
      deps.settingRepo.updateDailyLeadDropConfig({
        configuredExePath: status.currentExePath,
        lastSchedulerStatus: status.registered ? 'registered' : 'disabled',
        lastSchedulerError: status.error,
        lastSchedulerCheckedAt: nowIsoUtc(),
      });
      return deps.dailyCoordinator.getSummary();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MARKETS_LIST, () =>
    handleSafely(deps.logger, 'markets.list', () => ({
      cells: deps.marketRepo.listCells(),
      rotationState: deps.marketRepo.getRotationState(),
    })),
  );

  ipcMain.handle(IPC_CHANNELS.MARKETS_CREATE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'markets.create', () => {
      const input = parseMarketCellCreateInput(rawInput);
      const categories = deps.dataLoader.loadCategories().categories;
      const cell = deps.marketRepo.createCell(input, categories);
      deps.auditRepo.record({
        actor: 'human',
        action: 'market_cell_created',
        entity: 'market_cell',
        entityId: cell.id,
        after: cell,
      });
      return cell;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MARKETS_TOGGLE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'markets.toggle', () => {
      const input = parseMarketCellToggleInput(rawInput);
      return deps.marketRepo.setCellEnabled(input.cellId, input.enabled);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MARKETS_DELETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'markets.delete', () => {
      const input = parseMarketCellDeleteInput(rawInput);
      deps.marketRepo.deleteCell(input.cellId);
      return { deleted: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MARKETS_REORDER, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'markets.reorder', () => {
      const input = parseMarketCellReorderInput(rawInput);
      return deps.marketRepo.reorderCells(input.orderedIds);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.COMPLIANCE_GET_POLICY, () =>
    handleSafely(deps.logger, 'compliance.getPolicy', () =>
      deps.settingRepo.getCountryCompliancePolicy(),
    ),
  );

  ipcMain.handle(IPC_CHANNELS.COMPLIANCE_UPDATE_POLICY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'compliance.updatePolicy', () => {
      const input = parseCountryCompliancePolicyUpdateInput(rawInput);
      return deps.settingRepo.updateCountryCompliancePolicy({
        allowDefault: input.allowDefault,
        manualApproval: input.manualApproval,
        excluded: input.excluded,
        legalNoticeAcknowledgedAt: nowIsoUtc(),
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.COMPLIANCE_GET_EXCEPTION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'compliance.getException', () => {
      const { id } = parseIdInput(rawInput, 'compliance.getException');
      return deps.scheduledSendRepo.getCountryLeadException(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.COMPLIANCE_GRANT_EXCEPTION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'compliance.grantException', () => {
      const input = parseGrantCountryLeadExceptionInput(rawInput);
      const business = deps.businessRepo.getById(input.businessId);
      if (!business) {
        throw new Error(`Business not found: ${input.businessId}`);
      }
      const policy = deps.settingRepo.getCountryCompliancePolicy();
      const { normalizedCountry, tier } = resolveCountryPolicyTier(business.countryCode, policy);
      if (!normalizedCountry) {
        throw new Error('Cannot grant manual country exception while country is unknown.');
      }
      const exc = deps.scheduledSendRepo.grantCountryLeadException({
        businessId: business.id,
        countryCode: normalizedCountry,
        policyTier: tier,
        verificationNote: input.verificationNote,
      });
      deps.crmRepo.addNote({
        businessId: business.id,
        body: `Granted manual country approval for ${normalizedCountry}: ${input.verificationNote}`,
      });
      return exc;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.COMPLIANCE_REVOKE_EXCEPTION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'compliance.revokeException', () => {
      const input = parseRevokeCountryLeadExceptionInput(rawInput);
      deps.scheduledSendRepo.revokeCountryLeadException(
        input.businessId,
        input.reason ?? 'Manual country approval revoked by user.',
      );
      return { revoked: true };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.BUSINESSES_SET_LEGAL_VERIFICATION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'businesses.setLegalVerification', () => {
      const input = parseSetBusinessLegalVerificationInput(rawInput);
      const updated = deps.businessRepo.setEntityLegalVerification({
        businessId: input.businessId,
        legalKind: input.legalKind,
        verifiedByHuman: input.verifiedByHuman,
        verificationNote: input.verificationNote,
      });
      deps.crmRepo.addNote({
        businessId: input.businessId,
        body: `Updated entity legal status to "${input.legalKind}" (human verified: ${input.verifiedByHuman ? 'yes' : 'no'}). ${input.verificationNote}`,
      });
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.BUSINESSES_SET_DNC, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'businesses.setDoNotContact', () => {
      const parsed = z
        .object({
          businessId: z.string().trim().min(1),
          doNotContact: z.boolean(),
        })
        .strict()
        .parse(rawInput);
      const updated = deps.businessRepo.setBusinessDoNotContact(parsed.businessId, parsed.doNotContact);
      if (parsed.doNotContact) {
        deps.followupRepo.stopActiveEnrollmentsForBusiness(
          parsed.businessId,
          'stopped_dnc',
          'Marked Do Not Contact by user.',
        );
      }
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SCHEDULED_SEND_AUTHORIZE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'scheduledSend.authorize', () => {
      const input = parseAuthorizeScheduledSendInput(rawInput);
      return deps.gmailSender.authorizeAndQueueScheduledSend(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SCHEDULED_SEND_LIST, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'scheduledSend.list', () => {
      const input = parseListScheduledSendsInput(rawInput);
      return deps.scheduledSendRepo.listAll(input.status);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SCHEDULED_SEND_CANCEL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'scheduledSend.cancel', () => {
      const input = parseScheduledSendCancelInput(rawInput);
      return deps.scheduledSendRepo.updateStatus(input.scheduledSendId, 'cancelled', {
        lastError: 'Cancelled by user.',
      });
    }),
  );

  // Phase 7: Evidence Depth IPC Handlers -----------------------------------

  const buildOllamaStatus = async (probeServer = false): Promise<OllamaSettingsStatusDto> => {
    const settings = deps.settingRepo.getOllamaSettings();
    let client: OllamaClient | null = null;
    let initError: string | null = null;
    try {
      client = new OllamaClient({
        endpoint: settings.endpoint,
        model: settings.model,
        guards: {
          getFreeSystemMb: () => Math.round(os.freemem() / BYTES_PER_MB),
          isMemoryGuardPaused: () => deps.workerHost.getTelemetry().memoryGuardPaused,
          isHeavyJobActive: () => deps.isHeavyJobActive(),
          isRenderWindowActive: () => deps.renderManager.isRenderingActive(),
        },
      });
    } catch (err) {
      initError = err instanceof Error ? err.message : 'Invalid Ollama configuration.';
    }

    const resource = client
      ? client.checkResourceEligibility()
      : { ready: false, reason: initError ?? 'Ollama configuration invalid.' };

    let reachable = false;
    let modelAvailable = false;
    let availableModels: string[] = [];

    if (probeServer && client) {
      const probe = await client.checkServerAndModel();
      reachable = probe.reachable;
      modelAvailable = probe.modelAvailable;
      availableModels = probe.availableModels;
      const updated = deps.settingRepo.updateOllamaSettings({
        lastTestStatus: probe.reachable && probe.modelAvailable ? 'ok' : 'error',
        lastTestMessage:
          probe.error ??
          `Connected to local Ollama (${settings.model} installed; ${resource.reason}).`,
        lastTestedAt: nowIsoUtc(),
      });
      return {
        ...updated,
        reachable,
        modelAvailable,
        availableModels,
        resourceReady: resource.ready,
        resourceReason: resource.reason,
      };
    }

    return {
      ...settings,
      reachable,
      modelAvailable,
      availableModels,
      resourceReady: resource.ready,
      resourceReason: resource.reason,
    };
  };

  ipcMain.handle(IPC_CHANNELS.AI_GET_OLLAMA_STATUS, () =>
    handleSafelyAsync(deps.logger, 'ai.getOllamaStatus', () => buildOllamaStatus(false)),
  );

  ipcMain.handle(IPC_CHANNELS.AI_UPDATE_OLLAMA_SETTINGS, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'ai.updateOllamaSettings', async () => {
      const input = parseOllamaSettingsUpdateInput(rawInput);
      // Validate loopback-only endpoint cleanly before storing
      new OllamaClient({ endpoint: input.endpoint, model: input.model });
      deps.settingRepo.updateOllamaSettings({
        enabled: input.enabled,
        endpoint: input.endpoint,
        model: input.model,
        lastTestStatus: 'untested',
        lastTestMessage: null,
        lastTestedAt: null,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'ai.ollama_settings_updated',
        entity: 'setting',
        entityId: 'ollama_settings',
        after: { enabled: input.enabled, endpoint: input.endpoint, model: input.model },
      });
      return buildOllamaStatus(false);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AI_TEST_OLLAMA_CONNECTION, () =>
    handleSafelyAsync(deps.logger, 'ai.testOllamaConnection', () => buildOllamaStatus(true)),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_GET_PSI_SETTINGS, () =>
    handleSafely(deps.logger, 'research.getPsiSettings', () => ({
      hasApiKey: deps.secretVault.hasPsiApiKey(),
      safeStorageAvailable: deps.secretVault.isAvailable(),
      autoRunOnOfficialSite: deps.settingRepo.getPsiSettingsMeta().autoRunOnOfficialSite,
    })),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_UPDATE_PSI_SETTINGS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.updatePsiSettings', () => {
      const input = parsePsiSettingsUpdateInput(rawInput);
      if (input.clearApiKey) {
        deps.secretVault.clearPsiApiKey();
      } else if (input.apiKey && input.apiKey.trim().length > 0) {
        deps.secretVault.setPsiApiKey(input.apiKey);
      }
      const meta = deps.settingRepo.updatePsiSettingsMeta({
        autoRunOnOfficialSite: input.autoRunOnOfficialSite,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'research.psi_settings_updated',
        entity: 'setting',
        entityId: 'psi_settings_meta',
        after: {
          hasApiKey: deps.secretVault.hasPsiApiKey(),
          autoRunOnOfficialSite: meta.autoRunOnOfficialSite,
        },
      });
      return {
        hasApiKey: deps.secretVault.hasPsiApiKey(),
        safeStorageAvailable: deps.secretVault.isAvailable(),
        autoRunOnOfficialSite: meta.autoRunOnOfficialSite,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_RUN_PSI, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'research.runPsiForBusiness', async () => {
      const input = parseRunPsiForBusinessInput(rawInput);
      return deps.psiService.runForBusiness({
        businessId: input.businessId,
        force: input.force,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_GET_PSI, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.getPsiForBusiness', () => {
      const { id } = parseIdInput(rawInput, 'research.getPsiForBusiness');
      return deps.phase7Repo.getLatestPsiForBusiness(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_RUN_JS_RENDER, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'research.runJsRenderForBusiness', async () => {
      const input = parseRunJsRenderForBusinessInput(rawInput);
      const telemetry = deps.workerHost.getTelemetry();
      if (telemetry.memoryGuardPaused || Math.round(os.freemem() / BYTES_PER_MB) < 2048) {
        throw new Error(
          'Free system memory is below 2048 MB; close heavy background apps before running a live website render.',
        );
      }
      if (deps.isHeavyJobActive()) {
        throw new Error(
          'A heavy search or website research task is currently running. Wait for it to finish or pause it before rendering a live website.',
        );
      }
      const business = deps.businessRepo.getById(input.businessId);
      if (!business || business.mergedIntoId) {
        throw new Error(`Business not found: ${input.businessId}`);
      }
      const websites = deps.websiteRepo.listByBusiness(business.id);
      const preferred =
        websites.find(
          (w) =>
            w.classification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
            w.classification === 'WEBSITE_POSSIBLY_OUTDATED',
        ) ?? websites[0];
      if (!preferred?.url) {
        throw new Error('Business has no candidate or official website URL to render.');
      }

      const allowedHosts = websites
        .flatMap((w) => [w.url, w.finalUrl])
        .filter((u): u is string => Boolean(u))
        .map((u) => {
          try {
            return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
          } catch {
            return '';
          }
        })
        .filter(Boolean);

      const outcome = await deps.renderManager.renderWebsiteAndCapture({
        targetUrl: preferred.finalUrl ?? preferred.url,
        allowedRedirectHosts: allowedHosts,
        captureScreenshot: input.captureScreenshot,
      });

      const jsRenderEvidence = deps.evidenceRepo.append({
        businessId: business.id,
        kind: 'js_render',
        url: outcome.finalUrl,
        observedAt: outcome.capturedAt,
        value: {
          requestedUrl: outcome.requestedUrl,
          finalUrl: outcome.finalUrl,
          timedOut: outcome.timedOut,
          failed: outcome.failed,
          errorMessage: outcome.errorMessage,
          visibleTextSample: outcome.visibleTextSample,
          visibleTextLength: outcome.visibleTextLength,
          signals: outcome.signals,
          blockedEvents: outcome.blockedEvents,
        },
        collectorVersion: COLLECTOR_VERSION,
      });

      if (!outcome.failed && outcome.detectors) {
        deps.evidenceRepo.append({
          businessId: business.id,
          kind: 'detector',
          url: outcome.finalUrl,
          observedAt: outcome.capturedAt,
          value: { detectors: outcome.detectors, source: 'js_render' },
          collectorVersion: COLLECTOR_VERSION,
        });
      }

      let screenshotEvidence = null;
      if (outcome.screenshot) {
        screenshotEvidence = deps.evidenceRepo.append({
          businessId: business.id,
          kind: 'screenshot',
          url: outcome.finalUrl,
          observedAt: outcome.capturedAt,
          artifactPath: outcome.screenshot.artifactPath,
          value: {
            mimeType: outcome.screenshot.mimeType,
            fileSizeBytes: outcome.screenshot.fileSizeBytes,
            sha256Hash: outcome.screenshot.sha256Hash,
            viewport: outcome.screenshot.viewport,
            sourceUrl: outcome.finalUrl,
            capturedAt: outcome.capturedAt,
          },
          collectorVersion: COLLECTOR_VERSION,
        });
      }

      return {
        jsRenderEvidence,
        screenshotEvidence,
        blockedEvents: outcome.blockedEvents,
        timedOut: outcome.timedOut,
        failed: outcome.failed,
        errorMessage: outcome.errorMessage,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_DELETE_SCREENSHOT, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.deleteScreenshotArtifact', () => {
      const input = parseDeleteScreenshotArtifactInput(rawInput);
      return deps.phase7Repo.deleteScreenshotArtifact({
        evidenceId: input.evidenceId,
        allowedArtifactsRoot: path.join(deps.artifactsDir, 'screenshots'),
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.RESEARCH_READ_ARTIFACT_DATA_URL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'research.readArtifactDataUrl', () => {
      const input = parseReadArtifactDataUrlInput(rawInput);
      const allowedRoot = path.resolve(
        deps.artifactsDir,
        input.kind === 'screenshot' ? 'screenshots' : 'mockups',
      );
      let artifactPath: string | null = null;
      let mimeType = 'image/png';

      if (input.kind === 'screenshot') {
        const ev = deps.evidenceRepo.getById(input.id);
        if (!ev || ev.kind !== 'screenshot') {
          return null;
        }
        artifactPath = ev.artifactPath;
        mimeType = 'image/jpeg';
      } else {
        const row = deps.phase7Repo.getMockupById(input.id);
        if (!row) {
          return null;
        }
        artifactPath = row.artifactPath;
        mimeType = 'image/png';
      }

      if (!artifactPath) {
        return null;
      }

      const resolvedTarget = path.resolve(artifactPath);
      const rel = path.relative(allowedRoot, resolvedTarget);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error('Refused to read artifact outside managed workspace directory.');
      }
      if (!fs.existsSync(resolvedTarget)) {
        return null;
      }
      const bytes = fs.readFileSync(resolvedTarget);
      return `data:${mimeType};base64,${bytes.toString('base64')}`;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_GENERATE_MULTICHANNEL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.generateMultichannel', () => {
      const input = parseGenerateMultichannelDraftInput(rawInput);
      const res = deps.draftRunner.generateMultichannelDraft(input);
      return {
        draft: res.draft,
        waMeLink: res.bundle.waMeLink,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.DRAFTS_UPDATE_LOCAL_MULTICHANNEL, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'drafts.updateLocalMultichannel', () => {
      const input = parseUpdateLocalMultichannelDraftInput(rawInput);
      return deps.draftRepo.updateLocalMultichannelDraft(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.EXPORTS_MINI_AUDIT_PDF, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'exports.miniAuditPdf', async () => {
      const input = parseExportMiniAuditPdfInput(rawInput);
      const res = await deps.auditPdfExporter.promptAndExportMiniAuditPdf(input.businessId);
      if (res.saved) {
        deps.auditRepo.record({
          actor: 'human',
          action: 'export.mini_audit_pdf',
          entity: 'business',
          entityId: input.businessId,
          after: {
            observationCount: res.observationCount,
            fileName: res.filePath ? path.basename(res.filePath) : undefined,
          },
        });
      }
      return {
        saved: res.saved,
        cancelled: res.cancelled,
        fileName: res.filePath ? path.basename(res.filePath) : undefined,
        observationCount: res.observationCount,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MOCKUPS_GENERATE, (_event, rawInput: unknown) =>
    handleSafelyAsync(deps.logger, 'mockups.generate', async () => {
      const input = parseGeneratePreviewMockupInput(rawInput);
      const business = deps.businessRepo.getById(input.businessId);
      if (!business || business.mergedIntoId) {
        throw new Error(`Business not found: ${input.businessId}`);
      }
      const websites = deps.websiteRepo.listByBusiness(business.id);
      const facts = deps.factRepo.listByBusiness(business.id);
      const classFact = facts.find(
        (f) => f.key === 'website_classification' && f.status !== 'rejected' && f.status !== 'superseded',
      );
      let websiteClassification = websites[0]?.classification ?? 'INSUFFICIENT_EVIDENCE';
      if (classFact) {
        try {
          const parsedVal = JSON.parse(classFact.valueJson) as unknown;
          if (typeof parsedVal === 'string') {
            websiteClassification = parsedVal as typeof websiteClassification;
          }
        } catch {
          // keep fallback
        }
      }
      const categoryLabel =
        business.categoryCode?.replace(/_/g, ' ') ?? 'Local Business';
      const tpl = buildPreviewMockupTemplate({
        business,
        websiteClassification,
        categoryLabel,
      });
      const rendered = await deps.renderManager.renderOfflineHtmlToPng(tpl.html, business.id);
      const record = deps.phase7Repo.savePreviewMockup({
        businessId: business.id,
        templateVersion: tpl.templateVersion,
        label: tpl.label,
        sourcedFields: {
          businessName: tpl.businessName,
          categoryLabel: tpl.categoryLabel,
          locationLabel: tpl.locationLabel,
          phone: tpl.phone,
        },
        artifactPath: rendered.artifactPath,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: 'mockup.generated',
        entity: 'business',
        entityId: business.id,
        after: { mockupId: record.id, templateVersion: record.templateVersion },
      });
      return record;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MOCKUPS_LIST, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'mockups.list', () => {
      const { id } = parseIdInput(rawInput, 'mockups.list');
      return deps.phase7Repo.listMockupsForBusiness(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MOCKUPS_MARK_REVIEWED, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'mockups.markReviewed', () => {
      const input = parseMarkMockupReviewedInput(rawInput);
      const updated = deps.phase7Repo.markMockupReviewed(input.mockupId);
      deps.auditRepo.record({
        actor: 'human',
        action: 'mockup.reviewed',
        entity: 'preview_mockup',
        entityId: updated.id,
        after: { reviewedByHuman: true, businessId: updated.businessId },
      });
      return updated;
    }),
  );

  // =========================================================================
  // Phase 8: Reply Logging, Explainable Learning & Hardening
  // =========================================================================

  const validatedRestoreRefs = new Map<string, string>();

  ipcMain.handle(IPC_CHANNELS.CRM_LIST_SENT_FOR_REPLY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.listSentForReply', () => {
      const { id } = parseIdInput(rawInput, 'crm.listSentForReply');
      return deps.replyRepo.listSentMessagesForReply(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CRM_LIST_REPLIES, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.listReplies', () => {
      const { id } = parseIdInput(rawInput, 'crm.listReplies');
      return deps.replyRepo.listRepliesForBusiness(id);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CRM_RECORD_REPLY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.recordReply', () => {
      const input = parseRecordManualReplyInput(rawInput);
      const reply = deps.replyRepo.recordManualReply(input);
      const stoppedCount = deps.followupRepo.stopActiveEnrollmentsForBusiness(
        input.businessId,
        'stopped_reply',
        `Reply recorded (${input.outcome}).`,
      );
      const biz = deps.businessRepo.getById(input.businessId);
      deps.notify?.(
        'Prospect Reply Logged',
        `${biz?.displayName ?? 'Prospect'} (${input.outcome})${stoppedCount > 0 ? ' — automated follow-ups stopped.' : '.'}`,
      );
      return reply;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.CRM_CORRECT_REPLY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'crm.correctReply', () => {
      const input = parseCorrectManualReplyInput(rawInput);
      return deps.replyRepo.correctManualReply(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.LEARNING_GET_SUMMARY, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'learning.getSummary', () => {
      const input = parseLearningCampaignFilterInput(rawInput);
      return deps.learningRepo.getSummary(input?.campaignId);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.LEARNING_RUN_ANALYSIS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'learning.runAnalysis', () => {
      const input = parseLearningCampaignFilterInput(rawInput);
      return deps.learningRepo.runAnalysisAndPersist(input?.campaignId);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.LEARNING_DECIDE_SUGGESTION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'learning.decideSuggestion', () => {
      const input = parseDecideWeightSuggestionInput(rawInput);
      return deps.learningRepo.decideSuggestion(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_GET_UPDATE_POLICY, () =>
    handleSafely(deps.logger, 'maintenance.getAutoUpdatePolicy', () => getAutoUpdatePolicy()),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_GET_BACKUP_STATUS, () =>
    handleSafely(deps.logger, 'maintenance.getBackupStatus', () => deps.backupService.getStatus()),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_CREATE_BACKUP, () =>
    handleSafely(deps.logger, 'maintenance.createBackup', () =>
      deps.backupService.createBackup({ trigger: 'manual' }),
    ),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_SELECT_VALIDATE_BACKUP, async () =>
    handleSafely(deps.logger, 'maintenance.selectAndValidateBackup', async () => {
      const result = await dialog.showOpenDialog({
        title: 'Select SQLite Backup to Validate & Restore',
        defaultPath: deps.backupService.getBackupsDir(),
        properties: ['openFile'],
        filters: [{ name: 'SQLite Database', extensions: ['sqlite', 'db'] }],
      });
      const chosenPath = result.filePaths[0];
      if (result.canceled || !chosenPath) {
        return { cancelled: true };
      }
      const validation = deps.backupService.validateBackupFile(chosenPath);
      if (!validation.valid) {
        return { cancelled: false, validation };
      }
      if (validatedRestoreRefs.size >= 20) {
        const oldestKey = validatedRestoreRefs.keys().next().value;
        if (oldestKey) {
          validatedRestoreRefs.delete(oldestKey);
        }
      }
      const backupRef = newUlid();
      validatedRestoreRefs.set(backupRef, validation.filePath);
      return {
        cancelled: false,
        backupRef,
        validation,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_CONFIRM_RESTORE, async (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'maintenance.confirmRestoreBackup', async () => {
      const input = parseConfirmRestoreBackupInput(rawInput);
      const refPath = validatedRestoreRefs.get(input.backupRef);
      const localMatch =
        refPath ??
        deps.backupService
          .listBackupFiles()
          .find((item) => item.fileName === input.backupRef)?.filePath;
      if (!localMatch) {
        throw new Error(
          'Backup selection expired or unrecognized. Please select and validate a backup archive first.',
        );
      }
      validatedRestoreRefs.delete(input.backupRef);
      return deps.backupService.restoreFromBackup({ sourceFilePath: localMatch });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_PREVIEW_RETENTION, () =>
    handleSafely(deps.logger, 'maintenance.previewRetention', () =>
      deps.retentionService.previewTwelveMonthEligible(),
    ),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_EXECUTE_RETENTION, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'maintenance.executeRetentionSweep', () => {
      const input = parseExecuteRetentionSweepInput(rawInput);
      return deps.retentionService.executeRetentionSweep({
        businessIds: input.businessIds,
        reason: input.reason,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_EXECUTE_SINGLE_DELETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'maintenance.executeSingleDeletion', () => {
      const input = parseExecuteSingleDeletionInput(rawInput);
      return deps.retentionService.executeSingleDeletionRequest({
        businessId: input.businessId,
        reason: input.reason,
      });
    }),
  );

  ipcMain.handle(IPC_CHANNELS.MAINTENANCE_LIST_DELETION_REQUESTS, () =>
    handleSafely(deps.logger, 'maintenance.listDeletionRequests', () =>
      deps.retentionService.listDeletionRequests(),
    ),
  );

  // Milestone 2: Source Health, NL Search, Direct URL Intake, Presets ---------
  ipcMain.handle(IPC_CHANNELS.SOURCES_LIST_HEALTH, () =>
    handleSafely(deps.logger, 'sources.listHealth', () => {
      // Keep osm_overpass and local parquet health synced against live config
      const gov = deps.quotaRepo.getGovernorSettings();
      const existingHealth = deps.categoryRepo.listSourceHealth();
      const osmRow = existingHealth.find((r) => r.sourceCode === 'osm_overpass');
      if (osmRow && osmRow.enabled) {
        if (!gov.nominatimContactEmail.trim() && osmRow.status === 'unknown') {
          deps.categoryRepo.recordSourceCheck(
            'osm_overpass',
            { status: 'needs_setup', errorMessage: 'Add contact email in Settings to use live OpenStreetMap.' },
          );
        } else if (gov.nominatimContactEmail.trim() && osmRow.status === 'needs_setup') {
          deps.categoryRepo.recordSourceCheck('osm_overpass', { status: 'healthy', errorMessage: null });
        }
      }
      return deps.categoryRepo.listSourceHealth();
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SOURCES_SET_ENABLED, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'sources.setEnabled', () => {
      const input = parseSetSourceEnabledInput(rawInput);
      const updated = deps.categoryRepo.setSourceEnabled(input.sourceCode, input.enabled);
      if (!updated) {
        throw new Error(`Discovery source "${input.sourceCode}" not found`);
      }
      return updated;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.NL_PARSE_SEARCH, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'search.parseNlQuery', () => {
      const input = parseNlSearchInput(rawInput);
      const activeServices = deps.serviceRepo.list().filter((s) => s.active).map((s) => s.code);
      return parseNaturalLanguageSearchQuery(input.prompt, activeServices);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.IMPORTS_DIRECT_URLS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'imports.directUrlIntake', () => {
      const input = parseDirectUrlIntakeInput(rawInput);
      const countryCode =
        input.country && input.country.trim().length === 2
          ? input.country.trim().toUpperCase()
          : null;
      const evaluation = parseDirectUrlIntakeLines(input.rawText, {
        categoryCode: input.categoryCode,
        city: input.city,
        state: input.state,
        countryCode,
      });
      const denylist = deps.dataLoader.loadDenylistDomains();
      const stats = deps.businessRepo.ingestCandidatesBatch(evaluation.validCandidates, {
        campaignId: input.campaignId ?? null,
        denylistDomains: denylist,
        fallbackCountryCode: countryCode,
      });
      deps.categoryRepo.recordSourceCheck('url_list', { status: 'healthy', errorMessage: null });
      return {
        ...stats,
        skipped: stats.skipped + evaluation.lineErrors.length,
        lineErrors: evaluation.lineErrors.slice(0, 50),
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.PRESETS_LIST, () =>
    handleSafely(deps.logger, 'search.listPresets', () => deps.presetRepo.list()),
  );

  ipcMain.handle(IPC_CHANNELS.PRESETS_SAVE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'search.savePreset', () => {
      const input = parseSaveSearchPresetInput(rawInput);
      return deps.presetRepo.save(input);
    }),
  );

  ipcMain.handle(IPC_CHANNELS.PRESETS_DELETE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'search.deletePreset', () => {
      const { id } = parseIdInput(rawInput, 'search.deletePreset');
      return { deleted: deps.presetRepo.delete(id) };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.SEARCH_QUICK_LOOKUP, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'search.quickLookup', () => {
      const input = parseQuickLookupInput(rawInput);

      const activeRun = deps.discoveryRepo.getActiveRun();
      if (activeRun) {
        throw new Error(
          'Another campaign discovery run is currently active. Pause or cancel it before starting a Quick Lookup.',
        );
      }

      const categories = loadCombinedCategories().categories;
      const services = deps.serviceRepo.list();
      const activeServiceCodes = services
        .filter((s) => s.active)
        .map((s) => s.code)
        .slice(0, 20);
      if (activeServiceCodes.length === 0) {
        throw new Error(
          'Please activate at least one service before running a Quick Lookup.',
        );
      }

      const playbooks = deps.playbookRepo.list(categories, services);
      const campaignName = `Quick Lookup: ${input.businessName} (${input.city}, ${input.country})`.slice(0, 120);
      const campaign = deps.campaignRepo.create(
        {
          name: campaignName,
          config: {
            locations: [
              {
                city: input.city,
                state: '',
                country: input.country,
              },
            ],
            categoryCodes: [],
            businessName: input.businessName,
            serviceCodes: activeServiceCodes,
            targetCount: 10,
            websiteFilter: 'no_website_found',
            minScore: 0,
            contactRequirement: 'email',
          },
        },
        categories,
        playbooks,
        services,
      );

      const run = deps.discoveryRepo.createRun(campaign.id, null);
      const job = deps.jobRepo.enqueueJob('campaign_discovery', {
        campaignId: campaign.id,
        runId: run.id,
      });
      const updated = deps.discoveryRepo.updateRun(run.id, { jobId: job.id, state: 'queued' });
      deps.discoveryRepo.appendEvent(
        campaign.id,
        'info',
        'validate',
        'Quick Lookup discovery job queued.',
      );
      deps.workerHost.wake();
      deps.broadcastDiscoveryProgress({ campaignId: campaign.id, runId: updated.id });
      return { campaignId: campaign.id, jobId: job.id };
    }),
  );

  // Milestone 4: Global Pause Switch, Gmail Readonly Opt-In, Mode 3 Auto-Send & Sequences
  ipcMain.handle(IPC_CHANNELS.OUTREACH_GET_GLOBAL_PAUSE, () =>
    handleSafely(deps.logger, 'outreach.getGlobalPause', () => ({
      paused: deps.settingRepo.getGlobalSendingPaused(),
    })),
  );

  ipcMain.handle(IPC_CHANNELS.OUTREACH_SET_GLOBAL_PAUSE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.setGlobalPause', () => {
      const input = parseSetGlobalSendingPausedInput(rawInput);
      const paused = deps.settingRepo.setGlobalSendingPaused(input.paused);
      deps.auditRepo.record({
        actor: 'human',
        action: paused ? 'outreach.global_paused' : 'outreach.global_resumed',
        entity: 'setting',
        entityId: 'outreach.pause_all_sending',
        after: { paused },
      });
      return { paused };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.GMAIL_GET_READONLY_OPTIN, () =>
    handleSafely(deps.logger, 'gmail.getReadonlyOptIn', () => ({
      enabled: deps.settingRepo.getGmailReadonlyOptIn(),
    })),
  );

  ipcMain.handle(IPC_CHANNELS.GMAIL_SET_READONLY_OPTIN, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'gmail.setReadonlyOptIn', () => {
      const input = parseSetGmailReadonlyOptInInput(rawInput);
      const enabled = deps.settingRepo.setGmailReadonlyOptIn(input.enabled);
      deps.auditRepo.record({
        actor: 'human',
        action: 'gmail.readonly_optin_changed',
        entity: 'setting',
        entityId: 'gmail.optional_readonly_enabled',
        after: { enabled },
      });
      return { enabled };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AUTOSEND_GET_STATUS, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.getAutoSendStatus', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'outreach.getAutoSendStatus');
      const { hash } = deps.autoSendExecutor.buildCurrentPolicySnapshot(campaignId);
      const authorization = deps.autoSendRepo.getByCampaign(campaignId);
      const logs = deps.autoSendRepo.listLogs(campaignId, 50);
      const sequence = deps.followupRepo.getSequenceForCampaign(campaignId);
      const enrollments = deps.followupRepo.listEnrollmentsForCampaign(campaignId);

      // Count reviewed approved & sent drafts on this campaign for test-batch progress visibility
      const profile = deps.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
      const campaignDrafts = deps.draftRepo.listOutbox('approved', profile);
      const campaignSent = deps.draftRepo.listOutbox('sent', profile);
      const campaignBizIds = new Set(
        deps.businessRepo.listBusinesses({ campaignId }).map((b) => b.id),
      );

      return {
        campaignId,
        globalPaused: deps.settingRepo.getGlobalSendingPaused(),
        currentPolicyHash: hash,
        approvedDraftsCount: campaignDrafts.filter((d) => campaignBizIds.has(d.draft.businessId))
          .length,
        sentMessagesCount: campaignSent.filter((d) => campaignBizIds.has(d.draft.businessId))
          .length,
        authorization,
        logs,
        sequence,
        enrollments,
      };
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AUTOSEND_AUTHORIZE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.authorizeAutoSend', () => {
      const input = parseAuthorizeAutoSendInput(rawInput);
      const { snapshot } = deps.autoSendExecutor.buildCurrentPolicySnapshot(input.campaignId);
      const record = deps.autoSendRepo.authorizeCampaign({
        snapshot,
        testBatchReviewedCount: input.testBatchReviewedCount,
        testBatchApproved: input.testBatchApproved,
        enabled: input.enabled,
      });
      deps.auditRepo.record({
        actor: 'human',
        action: record.enabled ? 'autosend.authorized' : 'autosend.saved_disabled',
        entity: 'auto_send_authorization',
        entityId: record.id,
        after: {
          campaignId: record.campaignId,
          policySnapshotHash: record.policySnapshotHash,
          testBatchReviewedCount: record.testBatchReviewedCount,
        },
      });
      return record;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AUTOSEND_SUSPEND, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.suspendAutoSend', () => {
      const { campaignId } = parseCampaignIdInput(rawInput, 'outreach.suspendAutoSend');
      const suspended = deps.autoSendRepo.suspendAuthorization(
        campaignId,
        'Paused manually by user.',
      );
      if (suspended) {
        deps.auditRepo.record({
          actor: 'human',
          action: 'autosend.manual_suspended',
          entity: 'auto_send_authorization',
          entityId: suspended.id,
          after: { campaignId },
        });
      }
      return suspended;
    }),
  );

  ipcMain.handle(IPC_CHANNELS.AUTOSEND_SAVE_FOLLOWUP_SEQUENCE, (_event, rawInput: unknown) =>
    handleSafely(deps.logger, 'outreach.saveFollowUpSequence', () => {
      const input = parseSaveFollowUpSequenceInput(rawInput);
      const seq = deps.followupRepo.saveAndApproveSequence(input);
      deps.auditRepo.record({
        actor: 'human',
        action: 'followup.sequence_approved',
        entity: 'followup_sequence',
        entityId: seq.id,
        after: {
          campaignId: seq.campaignId,
          active: seq.active,
          stepsCount: seq.steps.length,
          approvedHash: seq.approvedHash,
        },
      });
      return seq;
    }),
  );
}
