import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, type BuddyApi, type QuickLookupInput } from '../shared/ipc-contract';
import type {
  AddManualNoteInput,
  AddSuppressionInput,
  AiSettingsUpdateInput,
  GroqSettingsUpdateInput,
  AppStatus,
  AreaResolveInput,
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
  GovernorSettingsDtoInput,
  InsightsDashboardInput,
  ListBusinessesInput,
  ListJobsInput,
  ListOutboxInput,
  ListProspectsInput,
  ListResearchSummariesInput,
  ManualBusinessInput,
  OutreachLimitsUpdateInput,
  ProfileSettingsInput,
  RefreshRemoteExtractInput,
  RegisterLocalExtractInput,
  RequestSendConfirmationInput,
  ResearchBusinessInput,
  RunBusinessIntelInput,
  RunCampaignIntelInput,
  SaveManualAreaInput,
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
  AuthorizeScheduledSendInput,
  CountryCompliancePolicyUpdateInput,
  DailyLeadDropConfigUpdateInput,
  GrantCountryLeadExceptionInput,
  MarketCellCreateInput,
  MarketCellReorderInput,
  MarketCellToggleInput,
  SetBusinessLegalVerificationInput,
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
  ConfirmRestoreBackupInput,
  CorrectManualReplyInput,
  DecideWeightSuggestionInput,
  ExecuteRetentionSweepInput,
  ExecuteSingleDeletionInput,
  LearningCampaignFilterInput,
  OpenExternalWaMeInput,
  QuickAddPresetServicesInput,
  RecordManualReplyInput,
  CreateCustomCategoryInput,
  DirectUrlIntakeInput,
  FindOrCreateNicheInput,
  ParseNlSearchInput,
  SaveSearchPresetInput,
  SetSourceEnabledInput,
  AuthorizeAutoSendInput,
  SaveFollowUpSequenceInput,
  SetGlobalSendingPausedInput,
  SetGmailReadonlyOptInInput,
} from '../shared/schemas';
import type {
  DailyProgressEvent,
  DraftProgressEvent,
  ExportProgressEvent,
  ResearchProgressEvent,
  ScheduledSendStatus,
  ScoringProgressEvent,
} from '../shared/types';

const buddyApi: BuddyApi = {
  app: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_STATUS),
    openExternalWaMe: (input: OpenExternalWaMeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_WAME, input),
  },
  home: {
    getSummary: () => ipcRenderer.invoke(IPC_CHANNELS.HOME_GET_SUMMARY),
  },
  jobs: {
    enqueueDummy: (input: EnqueueDummyJobInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.JOBS_ENQUEUE_DUMMY, input),
    listRecent: (input?: ListJobsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.JOBS_LIST_RECENT, input),
  },
  events: {
    onStatusUpdate: (listener: (status: AppStatus) => void) => {
      const handler = (_event: IpcRendererEvent, status: AppStatus) => {
        listener(status);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_STATUS_UPDATE, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_STATUS_UPDATE, handler);
      };
    },
    onDiscoveryProgress: (
      listener: (payload: { campaignId: string; runId: string }) => void,
    ) => {
      const handler = (
        _event: IpcRendererEvent,
        payload: { campaignId: string; runId: string },
      ) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_DISCOVERY_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_DISCOVERY_PROGRESS, handler);
      };
    },
    onResearchProgress: (listener: (payload: ResearchProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: ResearchProgressEvent) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_RESEARCH_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_RESEARCH_PROGRESS, handler);
      };
    },
    onScoringProgress: (listener: (payload: ScoringProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: ScoringProgressEvent) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_SCORING_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_SCORING_PROGRESS, handler);
      };
    },
    onDraftProgress: (listener: (payload: DraftProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: DraftProgressEvent) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_DRAFT_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_DRAFT_PROGRESS, handler);
      };
    },
    onExportProgress: (listener: (payload: ExportProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: ExportProgressEvent) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_EXPORT_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_EXPORT_PROGRESS, handler);
      };
    },
    onDailyProgress: (listener: (payload: DailyProgressEvent) => void) => {
      const handler = (_event: IpcRendererEvent, payload: DailyProgressEvent) => {
        listener(payload);
      };
      ipcRenderer.on(IPC_CHANNELS.EVENT_DAILY_PROGRESS, handler);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.EVENT_DAILY_PROGRESS, handler);
      };
    },
  },
  services: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SERVICES_LIST),
    create: (input: CreateServiceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_CREATE, input),
    update: (input: UpdateServiceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_UPDATE, input),
    setActive: (input: SetServiceActiveInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_SET_ACTIVE, input),
    quickAddPresets: (input: QuickAddPresetServicesInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SERVICES_QUICK_ADD_PRESETS, input),
  },
  catalog: {
    listCategories: () => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_LIST_CATEGORIES),
    listExtendedCategories: () =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_LIST_EXTENDED_CATEGORIES),
    createCustomCategory: (input: CreateCustomCategoryInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATEGORIES_CREATE_CUSTOM, input),
    findOrCreateNiche: (input: FindOrCreateNicheInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATEGORIES_FIND_OR_CREATE, input),
    listPlaybooks: () => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_LIST_PLAYBOOKS),
    getPlaybook: (categoryCode: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_GET_PLAYBOOK, { categoryCode }),
    validatePlaybook: (input: ValidatePlaybookInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_VALIDATE_PLAYBOOK, input),
    updatePlaybook: (input: UpdatePlaybookInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_UPDATE_PLAYBOOK, input),
    resetPlaybook: (categoryCode: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CATALOG_RESET_PLAYBOOK, { categoryCode }),
  },
  campaigns: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_LIST),
    get: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_GET, { id }),
    create: (input: CreateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_CREATE, input),
    update: (input: UpdateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_UPDATE, input),
    duplicate: (input: DuplicateCampaignInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_DUPLICATE, input),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.CAMPAIGNS_DELETE, { id }),
  },
  templates: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_LIST),
    create: (input: CreateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_CREATE, input),
    update: (input: UpdateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_UPDATE, input),
    duplicate: (input: DuplicateTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_DUPLICATE, input),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_DELETE, { id }),
    createCampaignFromTemplate: (input: CreateCampaignFromTemplateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.TEMPLATES_CREATE_CAMPAIGN, input),
  },
  settings: {
    getProfile: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET_PROFILE),
    updateProfile: (input: ProfileSettingsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE_PROFILE, input),
  },
  discovery: {
    start: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_START, { campaignId }),
    pause: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_PAUSE, { campaignId }),
    resume: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_RESUME, { campaignId }),
    cancel: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_CANCEL, { campaignId }),
    retryFailed: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_RETRY, { campaignId }),
    getStatus: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DISCOVERY_GET_STATUS, { campaignId }),
  },
  imports: {
    selectCsvFile: () => ipcRenderer.invoke(IPC_CHANNELS.IMPORTS_SELECT_CSV),
    validateCsvMapping: (input: ValidateCsvMappingInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORTS_VALIDATE_CSV, input),
    confirmCsvImport: (input: ConfirmCsvImportInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORTS_CONFIRM_CSV, input),
    manualCreate: (input: ManualBusinessInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORTS_MANUAL_CREATE, input),
    directUrlIntake: (input: DirectUrlIntakeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORTS_DIRECT_URLS, input),
  },
  sources: {
    listHealth: () => ipcRenderer.invoke(IPC_CHANNELS.SOURCES_LIST_HEALTH),
    setEnabled: (input: SetSourceEnabledInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SOURCES_SET_ENABLED, input),
  },
  search: {
    parseNlQuery: (input: ParseNlSearchInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.NL_PARSE_SEARCH, input),
    listPresets: () => ipcRenderer.invoke(IPC_CHANNELS.PRESETS_LIST),
    savePreset: (input: SaveSearchPresetInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.PRESETS_SAVE, input),
    deletePreset: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PRESETS_DELETE, { id }),
    quickLookup: (input: QuickLookupInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SEARCH_QUICK_LOOKUP, input),
  },
  businesses: {
    list: (input?: ListBusinessesInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.BUSINESSES_LIST, input),
    getDetails: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BUSINESSES_GET_DETAILS, { id }),
    setLegalVerification: (input: SetBusinessLegalVerificationInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.BUSINESSES_SET_LEGAL_VERIFICATION, input),
    setDoNotContact: (businessId: string, doNotContact: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.BUSINESSES_SET_DNC, { businessId, doNotContact }),
  },
  entities: {
    listMergeCandidates: (status?: 'pending' | 'merged' | 'rejected') =>
      ipcRenderer.invoke(
        IPC_CHANNELS.ENTITIES_LIST_MERGE_CANDIDATES,
        status ? { status } : undefined,
      ),
    confirmMerge: (input: ConfirmMergeInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.ENTITIES_CONFIRM_MERGE, input),
    rejectCandidate: (mergeCandidateId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ENTITIES_REJECT_CANDIDATE, { mergeCandidateId }),
    reverseMerge: (loserBusinessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ENTITIES_REVERSE_MERGE, { loserBusinessId }),
  },
  areas: {
    resolve: (input: AreaResolveInput) => ipcRenderer.invoke(IPC_CHANNELS.AREAS_RESOLVE, input),
    getCached: (input: AreaResolveInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AREAS_GET_CACHED, input),
    saveManual: (input: SaveManualAreaInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AREAS_SAVE_MANUAL, input),
  },
  extracts: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.EXTRACTS_LIST),
    registerLocal: (input: RegisterLocalExtractInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EXTRACTS_REGISTER_LOCAL, input),
    refreshRemote: (input: RefreshRemoteExtractInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EXTRACTS_REFRESH_REMOTE, input),
  },
  governor: {
    getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.GOVERNOR_GET_SETTINGS),
    updateSettings: (input: GovernorSettingsDtoInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.GOVERNOR_UPDATE_SETTINGS, input),
  },
  research: {
    startCampaign: (input: StartCampaignResearchInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_START_CAMPAIGN, input),
    researchBusiness: (input: ResearchBusinessInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_BUSINESS, input),
    getBusinessBundle: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_GET_BUSINESS_BUNDLE, { id: businessId }),
    listSummaries: (input: ListResearchSummariesInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_LIST_SUMMARIES, input),
    addManualNote: (input: AddManualNoteInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVIDENCE_ADD_MANUAL_NOTE, input),
    setFactDecision: (input: FactDecisionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.FACT_SET_DECISION, input),
    setWebsiteOverride: (input: WebsiteManualOverrideInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.WEBSITE_SET_MANUAL_OVERRIDE, input),
    setContactDecision: (input: ContactDecisionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CONTACT_SET_DECISION, input),
    runPsiForBusiness: (input: RunPsiForBusinessInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_RUN_PSI, input),
    getPsiForBusiness: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_GET_PSI, { id: businessId }),
    runJsRenderForBusiness: (input: RunJsRenderForBusinessInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_RUN_JS_RENDER, input),
    deleteScreenshotArtifact: (input: DeleteScreenshotArtifactInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_DELETE_SCREENSHOT, input),
    readArtifactDataUrl: (input: ReadArtifactDataUrlInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_READ_ARTIFACT_DATA_URL, input),
    getPsiSettings: () => ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_GET_PSI_SETTINGS),
    updatePsiSettings: (input: PsiSettingsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.RESEARCH_UPDATE_PSI_SETTINGS, input),
  },
  intel: {
    runCampaign: (input: RunCampaignIntelInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.INTEL_RUN_CAMPAIGN, input),
    runBusiness: (input: RunBusinessIntelInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.INTEL_RUN_BUSINESS, input),
    getBusinessBundle: (input: GetBusinessIntelBundleInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.INTEL_GET_BUSINESS_BUNDLE, input),
    listProspects: (input?: ListProspectsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROSPECTS_LIST, input),
  },
  ai: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AI_GET_STATUS),
    updateSettings: (input: AiSettingsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_UPDATE_SETTINGS, input),
    testConnection: () => ipcRenderer.invoke(IPC_CHANNELS.AI_TEST_CONNECTION),
    getGroqStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AI_GET_GROQ_STATUS),
    updateGroqSettings: (input: GroqSettingsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_UPDATE_GROQ_SETTINGS, input),
    testGroqConnection: () => ipcRenderer.invoke(IPC_CHANNELS.AI_TEST_GROQ_CONNECTION),
    getOllamaStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AI_GET_OLLAMA_STATUS),
    updateOllamaSettings: (input: OllamaSettingsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_UPDATE_OLLAMA_SETTINGS, input),
    testOllamaConnection: () => ipcRenderer.invoke(IPC_CHANNELS.AI_TEST_OLLAMA_CONNECTION),
  },
  gmail: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.GMAIL_GET_STATUS),
    connect: (input: GmailConfigConnectInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.GMAIL_CONNECT, input),
    disconnect: () => ipcRenderer.invoke(IPC_CHANNELS.GMAIL_DISCONNECT),
    getReadonlyOptIn: () => ipcRenderer.invoke(IPC_CHANNELS.GMAIL_GET_READONLY_OPTIN),
    setReadonlyOptIn: (input: SetGmailReadonlyOptInInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.GMAIL_SET_READONLY_OPTIN, input),
  },
  outreach: {
    getLimits: () => ipcRenderer.invoke(IPC_CHANNELS.OUTREACH_GET_LIMITS),
    updateLimits: (input: OutreachLimitsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.OUTREACH_UPDATE_LIMITS, input),
    getGlobalPause: () => ipcRenderer.invoke(IPC_CHANNELS.OUTREACH_GET_GLOBAL_PAUSE),
    setGlobalPause: (input: SetGlobalSendingPausedInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.OUTREACH_SET_GLOBAL_PAUSE, input),
    getAutoSendStatus: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUTOSEND_GET_STATUS, { campaignId }),
    authorizeAutoSend: (input: AuthorizeAutoSendInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUTOSEND_AUTHORIZE, input),
    suspendAutoSend: (campaignId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUTOSEND_SUSPEND, { campaignId }),
    saveFollowUpSequence: (input: SaveFollowUpSequenceInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUTOSEND_SAVE_FOLLOWUP_SEQUENCE, input),
  },
  drafts: {
    generateBusiness: (input: GenerateBusinessDraftInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_GENERATE_BUSINESS, input),
    generateBatch: (input: GenerateBatchDraftsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_GENERATE_BATCH, input),
    listBusiness: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_LIST_BUSINESS, { id: businessId }),
    listOutbox: (input?: ListOutboxInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_LIST_OUTBOX, input),
    getDetails: (draftId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_GET_DETAILS, { id: draftId }),
    updateContent: (input: UpdateDraftContentInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_UPDATE_CONTENT, input),
    setClaimDecision: (input: SetClaimDecisionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_SET_CLAIM_DECISION, input),
    approve: (draftId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_APPROVE, { id: draftId }),
    reject: (draftId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_REJECT, { id: draftId }),
    requestSendConfirmation: (input: RequestSendConfirmationInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_REQUEST_SEND_CONFIRMATION, input),
    confirmSend: (input: ConfirmSendDraftInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_CONFIRM_SEND, input),
    generateMultichannel: (input: GenerateMultichannelDraftInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_GENERATE_MULTICHANNEL, input),
    updateLocalMultichannel: (input: UpdateLocalMultichannelDraftInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DRAFTS_UPDATE_LOCAL_MULTICHANNEL, input),
  },
  suppression: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SUPPRESSION_LIST),
    add: (input: AddSuppressionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SUPPRESSION_ADD, input),
    remove: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.SUPPRESSION_REMOVE, { id }),
  },
  crm: {
    getTimeline: (input: CrmGetTimelineInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_GET_TIMELINE, input),
    transitionStage: (input: CrmTransitionStageInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_TRANSITION_STAGE, input),
    addNote: (input: CrmAddNoteInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_ADD_NOTE, input),
    listSentForReply: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_LIST_SENT_FOR_REPLY, { id: businessId }),
    listReplies: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_LIST_REPLIES, { id: businessId }),
    recordReply: (input: RecordManualReplyInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_RECORD_REPLY, input),
    correctReply: (input: CorrectManualReplyInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.CRM_CORRECT_REPLY, input),
  },
  reminders: {
    listToday: () => ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_LIST_TODAY),
    listBusiness: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_LIST_BUSINESS, { id: businessId }),
    create: (input: CrmCreateReminderInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_CREATE, input),
    complete: (input: CrmCompleteReminderInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_COMPLETE, input),
    reschedule: (input: CrmRescheduleReminderInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_RESCHEDULE, input),
    cancel: (input: CrmCancelReminderInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS_CANCEL, input),
  },
  insights: {
    getDashboard: (input?: InsightsDashboardInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.INSIGHTS_GET_DASHBOARD, input),
  },
  exports: {
    exportProspects: (input: ExportProspectsInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EXPORTS_PROSPECTS, input),
    exportMiniAuditPdf: (input: ExportMiniAuditPdfInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EXPORTS_MINI_AUDIT_PDF, input),
  },
  mockups: {
    generateForBusiness: (input: GeneratePreviewMockupInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKUPS_GENERATE, input),
    listForBusiness: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKUPS_LIST, { id: businessId }),
    markReviewed: (input: MarkMockupReviewedInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKUPS_MARK_REVIEWED, input),
  },
  daily: {
    getSummary: () => ipcRenderer.invoke(IPC_CHANNELS.DAILY_GET_SUMMARY),
    updateConfig: (input: DailyLeadDropConfigUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.DAILY_UPDATE_CONFIG, input),
    triggerNow: (allowRetryFailedOrPartial?: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.DAILY_TRIGGER_NOW, { allowRetryFailedOrPartial }),
    repairScheduler: () => ipcRenderer.invoke(IPC_CHANNELS.DAILY_REPAIR_SCHEDULER),
  },
  markets: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.MARKETS_LIST),
    create: (input: MarketCellCreateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MARKETS_CREATE, input),
    toggle: (input: MarketCellToggleInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MARKETS_TOGGLE, input),
    delete: (cellId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.MARKETS_DELETE, { cellId }),
    reorder: (input: MarketCellReorderInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MARKETS_REORDER, input),
  },
  compliance: {
    getPolicy: () => ipcRenderer.invoke(IPC_CHANNELS.COMPLIANCE_GET_POLICY),
    updatePolicy: (input: CountryCompliancePolicyUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.COMPLIANCE_UPDATE_POLICY, input),
    getException: (businessId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.COMPLIANCE_GET_EXCEPTION, { id: businessId }),
    grantException: (input: GrantCountryLeadExceptionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.COMPLIANCE_GRANT_EXCEPTION, input),
    revokeException: (businessId: string, reason?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.COMPLIANCE_REVOKE_EXCEPTION, { businessId, reason }),
  },
  scheduledSend: {
    authorizeAndQueue: (input: AuthorizeScheduledSendInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SCHEDULED_SEND_AUTHORIZE, input),
    list: (status?: ScheduledSendStatus) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.SCHEDULED_SEND_LIST,
        status ? { status } : undefined,
      ),
    cancel: (scheduledSendId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.SCHEDULED_SEND_CANCEL, { scheduledSendId }),
  },
  learning: {
    getSummary: (input?: LearningCampaignFilterInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.LEARNING_GET_SUMMARY, input),
    runAnalysis: (input?: LearningCampaignFilterInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.LEARNING_RUN_ANALYSIS, input),
    decideSuggestion: (input: DecideWeightSuggestionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.LEARNING_DECIDE_SUGGESTION, input),
  },
  maintenance: {
    getAutoUpdatePolicy: () => ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_GET_UPDATE_POLICY),
    getBackupStatus: () => ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_GET_BACKUP_STATUS),
    createBackup: () => ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_CREATE_BACKUP),
    selectAndValidateBackup: () =>
      ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_SELECT_VALIDATE_BACKUP),
    confirmRestoreBackup: (input: ConfirmRestoreBackupInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_CONFIRM_RESTORE, input),
    previewRetention: () => ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_PREVIEW_RETENTION),
    executeRetentionSweep: (input: ExecuteRetentionSweepInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_EXECUTE_RETENTION, input),
    executeSingleDeletion: (input: ExecuteSingleDeletionInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_EXECUTE_SINGLE_DELETE, input),
    listDeletionRequests: () =>
      ipcRenderer.invoke(IPC_CHANNELS.MAINTENANCE_LIST_DELETION_REQUESTS),
  },
};

contextBridge.exposeInMainWorld('buddy', buddyApi);
