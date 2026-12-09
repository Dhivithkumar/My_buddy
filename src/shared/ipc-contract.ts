import { z } from 'zod';
import type { ParsedNaturalSearchQuery } from '../core/discovery/nl-query-parser';
import type { CsvRowValidationError } from '../core/discovery/csv';
import type { AreaResolution } from '../core/discovery/area';
import type {
  BatchIngestStats,
  BusinessDetailsRecord,
  BusinessRecord,
  CampaignEventRecord,
  DatasetExtractRecord,
  DiscoveryRunRecord,
  ExtendedCategoryRecord,
  MergeCandidateItem,
  SourceHealthRecord,
} from './types';
import type {
  AddManualNoteInput,
  AddSuppressionInput,
  AiSettingsUpdateInput,
  GroqSettingsUpdateInput,
  AppStatus,
  AreaResolveInput,
  CampaignRecord,
  CampaignTemplateRecord,
  CategoryLoadResult,
  ConfirmCsvImportInput,
  ConfirmMergeInput,
  ConfirmSendDraftInput,
  ContactDecisionInput,
  CreateCampaignFromTemplateInput,
  CreateCampaignInput,
  CreateServiceInput,
  CreateTemplateInput,
  CrmAddNoteInput,
  CrmCancelReminderInput,
  CrmCompleteReminderInput,
  CrmCreateReminderInput,
  CrmGetTimelineInput,
  CrmRescheduleReminderInput,
  CrmTransitionStageInput,
  DuplicateCampaignInput,
  DuplicateTemplateInput,
  EnqueueDummyJobInput,
  ExportProspectsInput,
  FactDecisionInput,
  GenerateBatchDraftsInput,
  GenerateBusinessDraftInput,
  GetBusinessIntelBundleInput,
  GmailConfigConnectInput,
  GovernorSettingsDto,
  GovernorSettingsDtoInput,
  InsightsDashboardInput,
  JobRecord,
  ListBusinessesInput,
  ListJobsInput,
  ListOutboxInput,
  ListProspectsInput,
  ListResearchSummariesInput,
  ManualBusinessInput,
  OutreachLimitsUpdateInput,
  PlaybookLoadResult,
  PlaybookRecord,
  PlaybookValidationResult,
  ProfileSettings,
  ProfileSettingsInput,
  RefreshRemoteExtractInput,
  RegisterLocalExtractInput,
  RequestSendConfirmationInput,
  ResearchBusinessInput,
  RunBusinessIntelInput,
  RunCampaignIntelInput,
  SaveManualAreaInput,
  ServiceRecord,
  SetClaimDecisionInput,
  SetServiceActiveInput,
  StartCampaignResearchInput,
  UpdateCampaignInput,
  UpdateDraftContentInput,
  UpdatePlaybookInput,
  UpdateServiceInput,
  UpdateTemplateInput,
  ValidateCsvMappingInput,
  ValidatePlaybookInput,
  WebsiteManualOverrideInput,
  // Phase 6b: Daily Lead Drop, Market Rotation, Compliance & Scheduled Send
  AuthorizeScheduledSendInput,
  CountryCompliancePolicyUpdateInput,
  DailyLeadDropConfigUpdateInput,
  GrantCountryLeadExceptionInput,
  MarketCellCreateInput,
  MarketCellReorderInput,
  MarketCellToggleInput,
  SetBusinessLegalVerificationInput,
  // Phase 7: Evidence Depth
  DeleteScreenshotArtifactInput,
  ExportMiniAuditPdfInput,
  GenerateMultichannelDraftInput,
  GeneratePreviewMockupInput,
  MarkMockupReviewedInput,
  OllamaSettingsUpdateInput,
  PsiSettingsUpdateInput,
  ReadArtifactDataUrlInput,
  RunJsRenderForBusinessInput,
  RunPsiForBusinessInput,
  UpdateLocalMultichannelDraftInput,
  // Phase 8: Learning + Hardening
  ConfirmRestoreBackupInput,
  CorrectManualReplyInput,
  DecideWeightSuggestionInput,
  ExecuteRetentionSweepInput,
  ExecuteSingleDeletionInput,
  LearningCampaignFilterInput,
  OpenExternalWaMeInput,
  QuickAddPresetServicesInput,
  RecordManualReplyInput,
  // Milestone 2: Custom Categories, NL Search, Source Health, Direct URLs, Presets
  CreateCustomCategoryInput,
  DirectUrlIntakeInput,
  FindOrCreateNicheInput,
  ParseNlSearchInput,
  SaveSearchPresetInput,
  SearchPresetRecord,
  SetSourceEnabledInput,
  // Milestone 4: Mode 3 Auto-Send & Global Kill Switch
  AuthorizeAutoSendInput,
  SaveFollowUpSequenceInput,
  SetGlobalSendingPausedInput,
  SetGmailReadonlyOptInInput,
} from './schemas';
import type { CountryCompliancePolicy } from '../core/compliance/countries';
import type { MarketCellRecord, MarketRotationStateRecord } from '../core/markets/rotation';
import type {
  AiProviderStatusDto,
  AutoSendAuthorizationDto,
  AutoSendCampaignStatusDto,
  AutoUpdatePolicyDto,
  FollowUpSequenceDto,
  BackupFileInfo,
  BackupStatusDto,
  BackupValidationDto,
  BusinessIntelBundle,
  BusinessResearchBundle,
  BusinessResearchSummaryItem,
  ContactPointRecord,
  CountryLeadExceptionRecord,
  CrmActivityRecord,
  CrmReminderRecord,
  CrmStageHistoryRecord,
  CrmTimelineBundle,
  DailyLeadDropConfigDto,
  DailyLeadDropSummaryDto,
  DailyProgressEvent,
  DailyRunRecordDto,
  DeletionRequestRecord,
  HomeSummaryDto,
  DraftClaimRecord,
  DraftProgressEvent,
  DraftRecord,
  DraftSendConfirmationTicket,
  EvidenceRecord,
  ExportProgressEvent,
  ExportResultDto,
  FactRecord,
  GmailStatusDto,
  GroqSettingsStatusDto,
  InsightsDashboardDto,
  LearningSummaryDto,
  OllamaSettingsStatusDto,
  OutboundMessageRecord,
  OutboxRowItem,
  OutreachLimitsDto,
  PreviewMockupRecord,
  ProspectListResult,
  PsiResultDto,
  PsiSettingsStatusDto,
  ReplyRecord,
  ResearchProgressEvent,
  RetentionExecutionResult,
  RetentionPreviewResult,
  ScheduledSendRecord,
  ScheduledSendStatus,
  ScoringProgressEvent,
  ScoringWeightsVersionRecord,
  SentMessageForReplyDto,
  SharedCrmStage,
  SuppressionRecord,
  TodaySummaryDto,
  WebsiteRecord,
  WeightSuggestionRecord,
} from './types';

export const IPC_CHANNELS = {
  // Phase 0
  APP_GET_STATUS: 'buddy:app:get-status',
  APP_OPEN_EXTERNAL_WAME: 'buddy:app:open-external-wame',
  HOME_GET_SUMMARY: 'buddy:home:get-summary',
  JOBS_ENQUEUE_DUMMY: 'buddy:jobs:enqueue-dummy',
  JOBS_LIST_RECENT: 'buddy:jobs:list-recent',
  EVENT_STATUS_UPDATE: 'buddy:event:status-update',

  // Phase 1: Services
  SERVICES_LIST: 'buddy:services:list',
  SERVICES_CREATE: 'buddy:services:create',
  SERVICES_UPDATE: 'buddy:services:update',
  SERVICES_SET_ACTIVE: 'buddy:services:set-active',
  SERVICES_QUICK_ADD_PRESETS: 'buddy:services:quick-add-presets',

  // Phase 1: Categories & Playbooks
  CATALOG_LIST_CATEGORIES: 'buddy:catalog:list-categories',
  CATALOG_LIST_PLAYBOOKS: 'buddy:catalog:list-playbooks',
  CATALOG_GET_PLAYBOOK: 'buddy:catalog:get-playbook',
  CATALOG_VALIDATE_PLAYBOOK: 'buddy:catalog:validate-playbook',
  CATALOG_UPDATE_PLAYBOOK: 'buddy:catalog:update-playbook',
  CATALOG_RESET_PLAYBOOK: 'buddy:catalog:reset-playbook',

  // Phase 1: Campaigns
  CAMPAIGNS_LIST: 'buddy:campaigns:list',
  CAMPAIGNS_GET: 'buddy:campaigns:get',
  CAMPAIGNS_CREATE: 'buddy:campaigns:create',
  CAMPAIGNS_UPDATE: 'buddy:campaigns:update',
  CAMPAIGNS_DUPLICATE: 'buddy:campaigns:duplicate',
  CAMPAIGNS_DELETE: 'buddy:campaigns:delete',

  // Phase 1: Templates
  TEMPLATES_LIST: 'buddy:templates:list',
  TEMPLATES_CREATE: 'buddy:templates:create',
  TEMPLATES_UPDATE: 'buddy:templates:update',
  TEMPLATES_DUPLICATE: 'buddy:templates:duplicate',
  TEMPLATES_DELETE: 'buddy:templates:delete',
  TEMPLATES_CREATE_CAMPAIGN: 'buddy:templates:create-campaign',

  // Phase 1: Settings
  SETTINGS_GET_PROFILE: 'buddy:settings:get-profile',
  SETTINGS_UPDATE_PROFILE: 'buddy:settings:update-profile',

  // Phase 2: Discovery & Monitor
  DISCOVERY_START: 'buddy:discovery:start',
  DISCOVERY_PAUSE: 'buddy:discovery:pause',
  DISCOVERY_RESUME: 'buddy:discovery:resume',
  DISCOVERY_CANCEL: 'buddy:discovery:cancel',
  DISCOVERY_RETRY: 'buddy:discovery:retry',
  DISCOVERY_GET_STATUS: 'buddy:discovery:get-status',
  EVENT_DISCOVERY_PROGRESS: 'buddy:event:discovery-progress',

  // Phase 2: Imports (CSV + Manual)
  IMPORTS_SELECT_CSV: 'buddy:imports:select-csv',
  IMPORTS_VALIDATE_CSV: 'buddy:imports:validate-csv',
  IMPORTS_CONFIRM_CSV: 'buddy:imports:confirm-csv',
  IMPORTS_MANUAL_CREATE: 'buddy:imports:manual-create',

  // Phase 2: Businesses & Entities
  BUSINESSES_LIST: 'buddy:businesses:list',
  BUSINESSES_GET_DETAILS: 'buddy:businesses:get-details',
  ENTITIES_LIST_MERGE_CANDIDATES: 'buddy:entities:list-merge-candidates',
  ENTITIES_CONFIRM_MERGE: 'buddy:entities:confirm-merge',
  ENTITIES_REJECT_CANDIDATE: 'buddy:entities:reject-candidate',
  ENTITIES_REVERSE_MERGE: 'buddy:entities:reverse-merge',

  // Phase 2: Areas, Extracts & Governor
  AREAS_RESOLVE: 'buddy:areas:resolve',
  AREAS_GET_CACHED: 'buddy:areas:get-cached',
  AREAS_SAVE_MANUAL: 'buddy:areas:save-manual',
  EXTRACTS_LIST: 'buddy:extracts:list',
  EXTRACTS_REGISTER_LOCAL: 'buddy:extracts:register-local',
  EXTRACTS_REFRESH_REMOTE: 'buddy:extracts:refresh-remote',
  GOVERNOR_GET_SETTINGS: 'buddy:governor:get-settings',
  GOVERNOR_UPDATE_SETTINGS: 'buddy:governor:update-settings',

  // Phase 3: Website Intelligence, Contacts & Evidence
  RESEARCH_START_CAMPAIGN: 'buddy:research:start-campaign',
  RESEARCH_BUSINESS: 'buddy:research:business',
  RESEARCH_GET_BUSINESS_BUNDLE: 'buddy:research:get-business-bundle',
  RESEARCH_LIST_SUMMARIES: 'buddy:research:list-summaries',
  EVIDENCE_ADD_MANUAL_NOTE: 'buddy:evidence:add-manual-note',
  FACT_SET_DECISION: 'buddy:fact:set-decision',
  WEBSITE_SET_MANUAL_OVERRIDE: 'buddy:website:set-manual-override',
  CONTACT_SET_DECISION: 'buddy:contact:set-decision',
  EVENT_RESEARCH_PROGRESS: 'buddy:event:research-progress',

  // Phase 4: Opportunities & Deterministic Lead Scoring
  INTEL_RUN_CAMPAIGN: 'buddy:intel:run-campaign',
  INTEL_RUN_BUSINESS: 'buddy:intel:run-business',
  INTEL_GET_BUSINESS_BUNDLE: 'buddy:intel:get-business-bundle',
  PROSPECTS_LIST: 'buddy:prospects:list',
  EVENT_SCORING_PROGRESS: 'buddy:event:scoring-progress',

  // Phase 5: AI Outreach Drafts, Claim Approval, Suppression & Gmail
  AI_GET_STATUS: 'buddy:ai:get-status',
  AI_UPDATE_SETTINGS: 'buddy:ai:update-settings',
  AI_TEST_CONNECTION: 'buddy:ai:test-connection',
  AI_GET_GROQ_STATUS: 'buddy:ai:get-groq-status',
  AI_UPDATE_GROQ_SETTINGS: 'buddy:ai:update-groq-settings',
  AI_TEST_GROQ_CONNECTION: 'buddy:ai:test-groq-connection',
  GMAIL_GET_STATUS: 'buddy:gmail:get-status',
  GMAIL_CONNECT: 'buddy:gmail:connect',
  GMAIL_DISCONNECT: 'buddy:gmail:disconnect',
  OUTREACH_GET_LIMITS: 'buddy:outreach:get-limits',
  OUTREACH_UPDATE_LIMITS: 'buddy:outreach:update-limits',
  DRAFTS_GENERATE_BUSINESS: 'buddy:drafts:generate-business',
  DRAFTS_GENERATE_BATCH: 'buddy:drafts:generate-batch',
  DRAFTS_LIST_BUSINESS: 'buddy:drafts:list-business',
  DRAFTS_LIST_OUTBOX: 'buddy:drafts:list-outbox',
  DRAFTS_GET_DETAILS: 'buddy:drafts:get-details',
  DRAFTS_UPDATE_CONTENT: 'buddy:drafts:update-content',
  DRAFTS_SET_CLAIM_DECISION: 'buddy:drafts:set-claim-decision',
  DRAFTS_APPROVE: 'buddy:drafts:approve',
  DRAFTS_REJECT: 'buddy:drafts:reject',
  DRAFTS_REQUEST_SEND_CONFIRMATION: 'buddy:drafts:request-send-confirmation',
  DRAFTS_CONFIRM_SEND: 'buddy:drafts:confirm-send',
  SUPPRESSION_LIST: 'buddy:suppression:list',
  SUPPRESSION_ADD: 'buddy:suppression:add',
  SUPPRESSION_REMOVE: 'buddy:suppression:remove',
  EVENT_DRAFT_PROGRESS: 'buddy:event:draft-progress',

  // Phase 6: CRM Stage Machine, Activity Notes, Reminders, Export & Insights
  CRM_GET_TIMELINE: 'buddy:crm:get-timeline',
  CRM_TRANSITION_STAGE: 'buddy:crm:transition-stage',
  CRM_ADD_NOTE: 'buddy:crm:add-note',
  REMINDERS_LIST_TODAY: 'buddy:reminders:list-today',
  REMINDERS_LIST_BUSINESS: 'buddy:reminders:list-business',
  REMINDERS_CREATE: 'buddy:reminders:create',
  REMINDERS_COMPLETE: 'buddy:reminders:complete',
  REMINDERS_RESCHEDULE: 'buddy:reminders:reschedule',
  REMINDERS_CANCEL: 'buddy:reminders:cancel',
  INSIGHTS_GET_DASHBOARD: 'buddy:insights:get-dashboard',
  EXPORTS_PROSPECTS: 'buddy:exports:prospects',
  EVENT_EXPORT_PROGRESS: 'buddy:event:export-progress',

  // Phase 6b: Daily Lead Drop, Market Rotation, Compliance & Scheduled Send
  DAILY_GET_SUMMARY: 'buddy:daily:get-summary',
  DAILY_UPDATE_CONFIG: 'buddy:daily:update-config',
  DAILY_TRIGGER_NOW: 'buddy:daily:trigger-now',
  DAILY_REPAIR_SCHEDULER: 'buddy:daily:repair-scheduler',
  EVENT_DAILY_PROGRESS: 'buddy:event:daily-progress',
  MARKETS_LIST: 'buddy:markets:list',
  MARKETS_CREATE: 'buddy:markets:create',
  MARKETS_TOGGLE: 'buddy:markets:toggle',
  MARKETS_DELETE: 'buddy:markets:delete',
  MARKETS_REORDER: 'buddy:markets:reorder',
  COMPLIANCE_GET_POLICY: 'buddy:compliance:get-policy',
  COMPLIANCE_UPDATE_POLICY: 'buddy:compliance:update-policy',
  COMPLIANCE_GET_EXCEPTION: 'buddy:compliance:get-exception',
  COMPLIANCE_GRANT_EXCEPTION: 'buddy:compliance:grant-exception',
  COMPLIANCE_REVOKE_EXCEPTION: 'buddy:compliance:revoke-exception',
  BUSINESSES_SET_LEGAL_VERIFICATION: 'buddy:businesses:set-legal-verification',
  BUSINESSES_SET_DNC: 'buddy:businesses:set-dnc',
  SCHEDULED_SEND_AUTHORIZE: 'buddy:scheduled-send:authorize',
  SCHEDULED_SEND_LIST: 'buddy:scheduled-send:list',
  SCHEDULED_SEND_CANCEL: 'buddy:scheduled-send:cancel',

  // Phase 7: Evidence Depth
  RESEARCH_RUN_PSI: 'buddy:research:run-psi',
  RESEARCH_GET_PSI: 'buddy:research:get-psi',
  RESEARCH_RUN_JS_RENDER: 'buddy:research:run-js-render',
  RESEARCH_DELETE_SCREENSHOT: 'buddy:research:delete-screenshot',
  RESEARCH_GET_PSI_SETTINGS: 'buddy:research:get-psi-settings',
  RESEARCH_UPDATE_PSI_SETTINGS: 'buddy:research:update-psi-settings',
  RESEARCH_READ_ARTIFACT_DATA_URL: 'buddy:research:read-artifact-data-url',
  DRAFTS_GENERATE_MULTICHANNEL: 'buddy:drafts:generate-multichannel',
  DRAFTS_UPDATE_LOCAL_MULTICHANNEL: 'buddy:drafts:update-local-multichannel',
  EXPORTS_MINI_AUDIT_PDF: 'buddy:exports:mini-audit-pdf',
  MOCKUPS_GENERATE: 'buddy:mockups:generate',
  MOCKUPS_LIST: 'buddy:mockups:list',
  MOCKUPS_MARK_REVIEWED: 'buddy:mockups:mark-reviewed',
  AI_GET_OLLAMA_STATUS: 'buddy:ai:get-ollama-status',
  AI_UPDATE_OLLAMA_SETTINGS: 'buddy:ai:update-ollama-settings',
  AI_TEST_OLLAMA_CONNECTION: 'buddy:ai:test-ollama-connection',

  // Phase 8: Learning + Hardening
  CRM_LIST_SENT_FOR_REPLY: 'buddy:crm:list-sent-for-reply',
  CRM_LIST_REPLIES: 'buddy:crm:list-replies',
  CRM_RECORD_REPLY: 'buddy:crm:record-reply',
  CRM_CORRECT_REPLY: 'buddy:crm:correct-reply',
  LEARNING_GET_SUMMARY: 'buddy:learning:get-summary',
  LEARNING_RUN_ANALYSIS: 'buddy:learning:run-analysis',
  LEARNING_DECIDE_SUGGESTION: 'buddy:learning:decide-suggestion',
  MAINTENANCE_GET_UPDATE_POLICY: 'buddy:maintenance:get-update-policy',
  MAINTENANCE_GET_BACKUP_STATUS: 'buddy:maintenance:get-backup-status',
  MAINTENANCE_CREATE_BACKUP: 'buddy:maintenance:create-backup',
  MAINTENANCE_SELECT_VALIDATE_BACKUP: 'buddy:maintenance:select-validate-backup',
  MAINTENANCE_CONFIRM_RESTORE: 'buddy:maintenance:confirm-restore',
  MAINTENANCE_PREVIEW_RETENTION: 'buddy:maintenance:preview-retention',
  MAINTENANCE_EXECUTE_RETENTION: 'buddy:maintenance:execute-retention',
  MAINTENANCE_EXECUTE_SINGLE_DELETE: 'buddy:maintenance:execute-single-delete',
  MAINTENANCE_LIST_DELETION_REQUESTS: 'buddy:maintenance:list-deletion-requests',

  // Milestone 2: Custom Categories, NL Search, Source Health, URL Intake, Presets
  CATALOG_LIST_EXTENDED_CATEGORIES: 'buddy:catalog:list-extended-categories',
  CATEGORIES_CREATE_CUSTOM: 'buddy:categories:create-custom',
  CATEGORIES_FIND_OR_CREATE: 'buddy:categories:find-or-create',
  SOURCES_LIST_HEALTH: 'buddy:sources:list-health',
  SOURCES_SET_ENABLED: 'buddy:sources:set-enabled',
  NL_PARSE_SEARCH: 'buddy:nl:parse-search',
  IMPORTS_DIRECT_URLS: 'buddy:imports:direct-urls',
  PRESETS_LIST: 'buddy:presets:list',
  PRESETS_SAVE: 'buddy:presets:save',
  PRESETS_DELETE: 'buddy:presets:delete',
  SEARCH_QUICK_LOOKUP: 'buddy:search:quick-lookup',

  // Milestone 4: Mode 3 Auto-Send, Follow-Up Sequences & Emergency Pause Switch
  OUTREACH_GET_GLOBAL_PAUSE: 'buddy:outreach:get-global-pause',
  OUTREACH_SET_GLOBAL_PAUSE: 'buddy:outreach:set-global-pause',
  GMAIL_GET_READONLY_OPTIN: 'buddy:gmail:get-readonly-optin',
  GMAIL_SET_READONLY_OPTIN: 'buddy:gmail:set-readonly-optin',
  AUTOSEND_GET_STATUS: 'buddy:autosend:get-status',
  AUTOSEND_AUTHORIZE: 'buddy:autosend:authorize',
  AUTOSEND_SUSPEND: 'buddy:autosend:suspend',
  AUTOSEND_SAVE_FOLLOWUP_SEQUENCE: 'buddy:autosend:save-followup-sequence',
} as const;

export interface CsvSelectionResponse {
  cancelled: boolean;
  sessionId?: string;
  fileName?: string;
  headers?: string[];
  previewRows?: Record<string, string>[];
  totalEstimatedRows?: number;
}

export interface CsvValidationSummary {
  totalRows: number;
  validCount: number;
  rowErrors: CsvRowValidationError[];
}

export interface AreaResolveResponse {
  fromCache: boolean;
  ambiguous: boolean;
  matches: AreaResolution[];
}

export interface DiscoveryStatusResponse {
  run: DiscoveryRunRecord | null;
  events: CampaignEventRecord[];
}

export const QuickLookupInputSchema = z
  .object({
    businessName: z.string().trim().min(1, 'Business name is required').max(120),
    city: z.string().trim().min(1, 'City is required').max(80),
    country: z
      .string()
      .trim()
      .length(2, 'Country must be a 2-letter ISO code')
      .transform((val) => val.toUpperCase()),
  })
  .strict();

export type QuickLookupInput = z.input<typeof QuickLookupInputSchema>;
export type ParsedQuickLookupInput = z.output<typeof QuickLookupInputSchema>;

export function parseQuickLookupInput(rawInput: unknown): ParsedQuickLookupInput {
  const result = QuickLookupInputSchema.safeParse(rawInput);
  if (!result.success) {
    const issue = result.error.issues[0];
    const pathText = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    throw new Error(
      `Invalid IPC payload for search.quickLookup: ${pathText}${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}

export interface QuickLookupResponse {
  campaignId: string;
  jobId: string;
}

export interface BuddyApi {
  app: {
    getStatus: () => Promise<AppStatus>;
    openExternalWaMe: (input: OpenExternalWaMeInput) => Promise<{ opened: boolean }>;
  };
  home: {
    getSummary: () => Promise<HomeSummaryDto>;
  };
  jobs: {
    enqueueDummy: (input: EnqueueDummyJobInput) => Promise<JobRecord>;
    listRecent: (input?: ListJobsInput) => Promise<JobRecord[]>;
  };
  events: {
    onStatusUpdate: (listener: (status: AppStatus) => void) => () => void;
    onDiscoveryProgress: (listener: (payload: { campaignId: string; runId: string }) => void) => () => void;
    onResearchProgress: (listener: (payload: ResearchProgressEvent) => void) => () => void;
    onScoringProgress: (listener: (payload: ScoringProgressEvent) => void) => () => void;
    onDraftProgress: (listener: (payload: DraftProgressEvent) => void) => () => void;
    onExportProgress: (listener: (payload: ExportProgressEvent) => void) => () => void;
    onDailyProgress: (listener: (payload: DailyProgressEvent) => void) => () => void;
  };
  services: {
    list: () => Promise<ServiceRecord[]>;
    create: (input: CreateServiceInput) => Promise<ServiceRecord>;
    update: (input: UpdateServiceInput) => Promise<ServiceRecord>;
    setActive: (input: SetServiceActiveInput) => Promise<ServiceRecord>;
    quickAddPresets: (input: QuickAddPresetServicesInput) => Promise<ServiceRecord[]>;
  };
  catalog: {
    listCategories: () => Promise<CategoryLoadResult>;
    listExtendedCategories: () => Promise<ExtendedCategoryRecord[]>;
    createCustomCategory: (input: CreateCustomCategoryInput) => Promise<ExtendedCategoryRecord>;
    findOrCreateNiche: (input: FindOrCreateNicheInput) => Promise<ExtendedCategoryRecord>;
    listPlaybooks: () => Promise<PlaybookLoadResult>;
    getPlaybook: (categoryCode: string) => Promise<PlaybookRecord>;
    validatePlaybook: (input: ValidatePlaybookInput) => Promise<PlaybookValidationResult>;
    updatePlaybook: (input: UpdatePlaybookInput) => Promise<PlaybookRecord>;
    resetPlaybook: (categoryCode: string) => Promise<PlaybookRecord>;
  };
  campaigns: {
    list: () => Promise<CampaignRecord[]>;
    get: (id: string) => Promise<CampaignRecord>;
    create: (input: CreateCampaignInput) => Promise<CampaignRecord>;
    update: (input: UpdateCampaignInput) => Promise<CampaignRecord>;
    duplicate: (input: DuplicateCampaignInput) => Promise<CampaignRecord>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
  };
  templates: {
    list: () => Promise<CampaignTemplateRecord[]>;
    create: (input: CreateTemplateInput) => Promise<CampaignTemplateRecord>;
    update: (input: UpdateTemplateInput) => Promise<CampaignTemplateRecord>;
    duplicate: (input: DuplicateTemplateInput) => Promise<CampaignTemplateRecord>;
    delete: (id: string) => Promise<{ deleted: boolean }>;
    createCampaignFromTemplate: (
      input: CreateCampaignFromTemplateInput,
    ) => Promise<CampaignRecord>;
  };
  settings: {
    getProfile: () => Promise<ProfileSettings | null>;
    updateProfile: (input: ProfileSettingsInput) => Promise<ProfileSettings>;
  };
  discovery: {
    start: (campaignId: string) => Promise<DiscoveryRunRecord>;
    pause: (campaignId: string) => Promise<DiscoveryRunRecord>;
    resume: (campaignId: string) => Promise<DiscoveryRunRecord>;
    cancel: (campaignId: string) => Promise<DiscoveryRunRecord>;
    retryFailed: (campaignId: string) => Promise<DiscoveryRunRecord>;
    getStatus: (campaignId: string) => Promise<DiscoveryStatusResponse>;
  };
  imports: {
    selectCsvFile: () => Promise<CsvSelectionResponse>;
    validateCsvMapping: (input: ValidateCsvMappingInput) => Promise<CsvValidationSummary>;
    confirmCsvImport: (input: ConfirmCsvImportInput) => Promise<BatchIngestStats>;
    manualCreate: (input: ManualBusinessInput) => Promise<BatchIngestStats>;
    directUrlIntake: (
      input: DirectUrlIntakeInput,
    ) => Promise<BatchIngestStats & { lineErrors: Array<{ lineNumber: number; message: string }> }>;
  };
  sources: {
    listHealth: () => Promise<SourceHealthRecord[]>;
    setEnabled: (input: SetSourceEnabledInput) => Promise<SourceHealthRecord>;
  };
  search: {
    parseNlQuery: (input: ParseNlSearchInput) => Promise<ParsedNaturalSearchQuery>;
    listPresets: () => Promise<SearchPresetRecord[]>;
    savePreset: (input: SaveSearchPresetInput) => Promise<SearchPresetRecord>;
    deletePreset: (id: string) => Promise<{ deleted: boolean }>;
    quickLookup: (input: QuickLookupInput) => Promise<QuickLookupResponse>;
  };
  businesses: {
    list: (input?: ListBusinessesInput) => Promise<BusinessRecord[]>;
    getDetails: (id: string) => Promise<BusinessDetailsRecord>;
    setLegalVerification: (input: SetBusinessLegalVerificationInput) => Promise<BusinessRecord>;
    setDoNotContact: (businessId: string, doNotContact: boolean) => Promise<BusinessRecord>;
  };
  entities: {
    listMergeCandidates: (status?: 'pending' | 'merged' | 'rejected') => Promise<MergeCandidateItem[]>;
    confirmMerge: (input: ConfirmMergeInput) => Promise<{ merged: boolean }>;
    rejectCandidate: (mergeCandidateId: string) => Promise<{ rejected: boolean }>;
    reverseMerge: (loserBusinessId: string) => Promise<{ reversed: boolean }>;
  };
  areas: {
    resolve: (input: AreaResolveInput) => Promise<AreaResolveResponse>;
    getCached: (input: AreaResolveInput) => Promise<AreaResolution | null>;
    saveManual: (input: SaveManualAreaInput) => Promise<AreaResolution>;
  };
  extracts: {
    list: () => Promise<DatasetExtractRecord[]>;
    registerLocal: (input: RegisterLocalExtractInput) => Promise<DatasetExtractRecord | null>;
    refreshRemote: (input: RefreshRemoteExtractInput) => Promise<JobRecord>;
  };
  governor: {
    getSettings: () => Promise<GovernorSettingsDto>;
    updateSettings: (input: GovernorSettingsDtoInput) => Promise<GovernorSettingsDto>;
  };
  research: {
    startCampaign: (input: StartCampaignResearchInput) => Promise<JobRecord>;
    researchBusiness: (input: ResearchBusinessInput) => Promise<JobRecord>;
    getBusinessBundle: (businessId: string) => Promise<BusinessResearchBundle>;
    listSummaries: (input: ListResearchSummariesInput) => Promise<BusinessResearchSummaryItem[]>;
    addManualNote: (input: AddManualNoteInput) => Promise<EvidenceRecord>;
    setFactDecision: (input: FactDecisionInput) => Promise<FactRecord>;
    setWebsiteOverride: (input: WebsiteManualOverrideInput) => Promise<{
      website: WebsiteRecord | null;
      fact: FactRecord | null;
    }>;
    setContactDecision: (input: ContactDecisionInput) => Promise<ContactPointRecord>;
    runPsiForBusiness: (input: RunPsiForBusinessInput) => Promise<PsiResultDto>;
    getPsiForBusiness: (businessId: string) => Promise<PsiResultDto | null>;
    runJsRenderForBusiness: (input: RunJsRenderForBusinessInput) => Promise<{
      jsRenderEvidence: EvidenceRecord;
      screenshotEvidence: EvidenceRecord | null;
      blockedEvents: string[];
      timedOut: boolean;
      failed: boolean;
      errorMessage: string | null;
    }>;
    deleteScreenshotArtifact: (
      input: DeleteScreenshotArtifactInput,
    ) => Promise<{ deleted: boolean; evidenceId: string }>;
    readArtifactDataUrl: (input: ReadArtifactDataUrlInput) => Promise<string | null>;
    getPsiSettings: () => Promise<PsiSettingsStatusDto>;
    updatePsiSettings: (input: PsiSettingsUpdateInput) => Promise<PsiSettingsStatusDto>;
  };
  intel: {
    runCampaign: (input: RunCampaignIntelInput) => Promise<{ matchJob: JobRecord; scoreJob: JobRecord }>;
    runBusiness: (input: RunBusinessIntelInput) => Promise<{ matchJob: JobRecord; scoreJob: JobRecord }>;
    getBusinessBundle: (input: GetBusinessIntelBundleInput) => Promise<BusinessIntelBundle>;
    listProspects: (input?: ListProspectsInput) => Promise<ProspectListResult>;
  };
  ai: {
    getStatus: () => Promise<AiProviderStatusDto>;
    updateSettings: (input: AiSettingsUpdateInput) => Promise<AiProviderStatusDto>;
    testConnection: () => Promise<AiProviderStatusDto>;
    getGroqStatus: () => Promise<GroqSettingsStatusDto>;
    updateGroqSettings: (input: GroqSettingsUpdateInput) => Promise<GroqSettingsStatusDto>;
    testGroqConnection: () => Promise<GroqSettingsStatusDto>;
    getOllamaStatus: () => Promise<OllamaSettingsStatusDto>;
    updateOllamaSettings: (input: OllamaSettingsUpdateInput) => Promise<OllamaSettingsStatusDto>;
    testOllamaConnection: () => Promise<OllamaSettingsStatusDto>;
  };
  gmail: {
    getStatus: () => Promise<GmailStatusDto>;
    connect: (input: GmailConfigConnectInput) => Promise<GmailStatusDto>;
    disconnect: () => Promise<GmailStatusDto>;
    getReadonlyOptIn: () => Promise<{ enabled: boolean }>;
    setReadonlyOptIn: (input: SetGmailReadonlyOptInInput) => Promise<{ enabled: boolean }>;
  };
  outreach: {
    getLimits: () => Promise<OutreachLimitsDto>;
    updateLimits: (input: OutreachLimitsUpdateInput) => Promise<OutreachLimitsDto>;
    getGlobalPause: () => Promise<{ paused: boolean }>;
    setGlobalPause: (input: SetGlobalSendingPausedInput) => Promise<{ paused: boolean }>;
    getAutoSendStatus: (campaignId: string) => Promise<AutoSendCampaignStatusDto>;
    authorizeAutoSend: (input: AuthorizeAutoSendInput) => Promise<AutoSendAuthorizationDto>;
    suspendAutoSend: (campaignId: string) => Promise<AutoSendAuthorizationDto | null>;
    saveFollowUpSequence: (input: SaveFollowUpSequenceInput) => Promise<FollowUpSequenceDto>;
  };
  drafts: {
    generateBusiness: (input: GenerateBusinessDraftInput) => Promise<{
      drafts: OutboxRowItem[];
      cacheHits: number;
      fallbackCount: number;
    }>;
    generateBatch: (input: GenerateBatchDraftsInput) => Promise<{
      drafts: OutboxRowItem[];
      cacheHits: number;
      fallbackCount: number;
    }>;
    listBusiness: (businessId: string) => Promise<OutboxRowItem[]>;
    listOutbox: (input?: ListOutboxInput) => Promise<OutboxRowItem[]>;
    getDetails: (draftId: string) => Promise<OutboxRowItem | null>;
    updateContent: (input: UpdateDraftContentInput) => Promise<OutboxRowItem>;
    setClaimDecision: (input: SetClaimDecisionInput) => Promise<{
      draft: DraftRecord;
      claims: DraftClaimRecord[];
    }>;
    approve: (draftId: string) => Promise<OutboxRowItem>;
    reject: (draftId: string) => Promise<DraftRecord>;
    requestSendConfirmation: (
      input: RequestSendConfirmationInput,
    ) => Promise<DraftSendConfirmationTicket>;
    confirmSend: (input: ConfirmSendDraftInput) => Promise<{
      message: OutboundMessageRecord;
      warnings: string[];
    }>;
    generateMultichannel: (input: GenerateMultichannelDraftInput) => Promise<{
      draft: DraftRecord;
      waMeLink: string | null;
    }>;
    updateLocalMultichannel: (input: UpdateLocalMultichannelDraftInput) => Promise<DraftRecord>;
  };
  suppression: {
    list: () => Promise<SuppressionRecord[]>;
    add: (input: AddSuppressionInput) => Promise<SuppressionRecord>;
    remove: (id: string) => Promise<{ removed: boolean }>;
  };
  crm: {
    getTimeline: (input: CrmGetTimelineInput) => Promise<CrmTimelineBundle>;
    transitionStage: (input: CrmTransitionStageInput) => Promise<{
      fromStage: SharedCrmStage;
      toStage: SharedCrmStage;
      history: CrmStageHistoryRecord;
      activity: CrmActivityRecord;
    }>;
    addNote: (input: CrmAddNoteInput) => Promise<CrmActivityRecord>;
    listSentForReply: (businessId: string) => Promise<SentMessageForReplyDto[]>;
    listReplies: (businessId: string) => Promise<ReplyRecord[]>;
    recordReply: (input: RecordManualReplyInput) => Promise<ReplyRecord>;
    correctReply: (input: CorrectManualReplyInput) => Promise<ReplyRecord>;
  };
  reminders: {
    listToday: () => Promise<TodaySummaryDto>;
    listBusiness: (businessId: string) => Promise<CrmReminderRecord[]>;
    create: (input: CrmCreateReminderInput) => Promise<CrmReminderRecord>;
    complete: (input: CrmCompleteReminderInput) => Promise<CrmReminderRecord>;
    reschedule: (input: CrmRescheduleReminderInput) => Promise<CrmReminderRecord>;
    cancel: (input: CrmCancelReminderInput) => Promise<CrmReminderRecord>;
  };
  insights: {
    getDashboard: (input?: InsightsDashboardInput) => Promise<InsightsDashboardDto>;
  };
  exports: {
    exportProspects: (input: ExportProspectsInput) => Promise<ExportResultDto>;
    exportMiniAuditPdf: (input: ExportMiniAuditPdfInput) => Promise<{
      saved: boolean;
      cancelled?: boolean;
      fileName?: string;
      observationCount: number;
    }>;
  };
  mockups: {
    generateForBusiness: (input: GeneratePreviewMockupInput) => Promise<PreviewMockupRecord>;
    listForBusiness: (businessId: string) => Promise<PreviewMockupRecord[]>;
    markReviewed: (input: MarkMockupReviewedInput) => Promise<PreviewMockupRecord>;
  };
  daily: {
    getSummary: () => Promise<DailyLeadDropSummaryDto>;
    updateConfig: (input: DailyLeadDropConfigUpdateInput) => Promise<DailyLeadDropSummaryDto>;
    triggerNow: (allowRetryFailedOrPartial?: boolean) => Promise<{
      started: boolean;
      reason: string | null;
      run: DailyRunRecordDto | null;
    }>;
    repairScheduler: () => Promise<DailyLeadDropSummaryDto>;
  };
  markets: {
    list: () => Promise<{ cells: MarketCellRecord[]; rotationState: MarketRotationStateRecord }>;
    create: (input: MarketCellCreateInput) => Promise<MarketCellRecord>;
    toggle: (input: MarketCellToggleInput) => Promise<MarketCellRecord>;
    delete: (cellId: string) => Promise<{ deleted: boolean }>;
    reorder: (input: MarketCellReorderInput) => Promise<MarketCellRecord[]>;
  };
  compliance: {
    getPolicy: () => Promise<CountryCompliancePolicy>;
    updatePolicy: (input: CountryCompliancePolicyUpdateInput) => Promise<CountryCompliancePolicy>;
    getException: (businessId: string) => Promise<CountryLeadExceptionRecord | null>;
    grantException: (input: GrantCountryLeadExceptionInput) => Promise<CountryLeadExceptionRecord>;
    revokeException: (businessId: string, reason?: string) => Promise<{ revoked: boolean }>;
  };
  scheduledSend: {
    authorizeAndQueue: (input: AuthorizeScheduledSendInput) => Promise<ScheduledSendRecord>;
    list: (status?: ScheduledSendStatus) => Promise<ScheduledSendRecord[]>;
    cancel: (scheduledSendId: string) => Promise<ScheduledSendRecord>;
  };
  learning: {
    getSummary: (input?: LearningCampaignFilterInput) => Promise<LearningSummaryDto>;
    runAnalysis: (input?: LearningCampaignFilterInput) => Promise<{
      ready: boolean;
      totalSends: number;
      requiredSends: number;
      totalReplies: number;
      baselineReplyRate: number | null;
      statusMessage: string;
      savedSuggestions: WeightSuggestionRecord[];
    }>;
    decideSuggestion: (input: DecideWeightSuggestionInput) => Promise<{
      suggestion: WeightSuggestionRecord;
      activatedVersion: ScoringWeightsVersionRecord | null;
    }>;
  };
  maintenance: {
    getAutoUpdatePolicy: () => Promise<AutoUpdatePolicyDto>;
    getBackupStatus: () => Promise<BackupStatusDto>;
    createBackup: () => Promise<BackupFileInfo>;
    selectAndValidateBackup: () => Promise<{
      cancelled: boolean;
      backupRef?: string;
      validation?: BackupValidationDto;
    }>;
    confirmRestoreBackup: (input: ConfirmRestoreBackupInput) => Promise<{
      restoredFrom: string;
      safetyBackupFile: string;
      migrationCount: number;
      integrityOk: boolean;
    }>;
    previewRetention: () => Promise<RetentionPreviewResult>;
    executeRetentionSweep: (input: ExecuteRetentionSweepInput) => Promise<RetentionExecutionResult>;
    executeSingleDeletion: (input: ExecuteSingleDeletionInput) => Promise<RetentionExecutionResult>;
    listDeletionRequests: () => Promise<DeletionRequestRecord[]>;
  };
}
