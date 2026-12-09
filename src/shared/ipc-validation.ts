import type { ZodType } from 'zod';
import {
  AddManualNoteInputSchema,
  AddSuppressionInputSchema,
  AiSettingsUpdateInputSchema,
  GroqSettingsUpdateInputSchema,
  AreaResolveInputSchema,
  CampaignIdInputSchema,
  CategoryCodeInputSchema,
  ConfirmCsvImportInputSchema,
  ConfirmMergeInputSchema,
  ConfirmSendDraftInputSchema,
  ContactDecisionInputSchema,
  CreateCampaignFromTemplateInputSchema,
  CreateCampaignInputSchema,
  CreateServiceInputSchema,
  CreateTemplateInputSchema,
  CrmAddNoteInputSchema,
  CrmCancelReminderInputSchema,
  CrmCompleteReminderInputSchema,
  CrmCreateReminderInputSchema,
  CrmGetTimelineInputSchema,
  CrmRescheduleReminderInputSchema,
  CrmTransitionStageInputSchema,
  DummyJobPayload,
  DuplicateCampaignInputSchema,
  DuplicateTemplateInputSchema,
  EnqueueDummyJobInputSchema,
  ExportProspectsInputSchema,
  FactDecisionInputSchema,
  GenerateBatchDraftsInputSchema,
  GenerateBusinessDraftInputSchema,
  GetBusinessIntelBundleInputSchema,
  GmailConfigConnectInputSchema,
  GovernorSettingsInputSchema,
  IdInputSchema,
  InsightsDashboardInputSchema,
  ListBusinessesInputSchema,
  ListJobsInput,
  ListJobsInputSchema,
  ListMergeCandidatesInputSchema,
  ListOutboxInputSchema,
  ListProspectsInputSchema,
  ListResearchSummariesInputSchema,
  ManualBusinessInputSchema,
  OutreachLimitsUpdateInputSchema,
  ProfileSettingsSchema,
  RefreshRemoteExtractInputSchema,
  RegisterLocalExtractInputSchema,
  RejectMergeCandidateInputSchema,
  RemoveSuppressionInputSchema,
  RequestSendConfirmationInputSchema,
  ResearchBusinessInputSchema,
  ReverseMergeInputSchema,
  RunBusinessIntelInputSchema,
  RunCampaignIntelInputSchema,
  SaveManualAreaInputSchema,
  SetClaimDecisionInputSchema,
  SetServiceActiveInputSchema,
  StartCampaignResearchInputSchema,
  UpdateCampaignInputSchema,
  UpdateDraftContentInputSchema,
  UpdatePlaybookInputSchema,
  UpdateServiceInputSchema,
  UpdateTemplateInputSchema,
  ValidateCsvMappingInputSchema,
  ValidatePlaybookInputSchema,
  WebsiteManualOverrideInputSchema,
  AuthorizeScheduledSendInputSchema,
  CountryCompliancePolicyUpdateSchema,
  DailyLeadDropConfigUpdateSchema,
  DailyRunTriggerInputSchema,
  GrantCountryLeadExceptionInputSchema,
  ListScheduledSendsInputSchema,
  MarketCellCreateInputSchema,
  MarketCellDeleteInputSchema,
  MarketCellReorderInputSchema,
  MarketCellToggleInputSchema,
  RevokeCountryLeadExceptionInputSchema,
  ScheduledSendCancelInputSchema,
  SetBusinessLegalVerificationInputSchema,
  DeleteScreenshotArtifactInputSchema,
  ExportMiniAuditPdfInputSchema,
  GenerateMultichannelDraftInputSchema,
  GeneratePreviewMockupInputSchema,
  MarkMockupReviewedInputSchema,
  OllamaSettingsUpdateInputSchema,
  PsiSettingsUpdateInputSchema,
  ReadArtifactDataUrlInputSchema,
  RunJsRenderForBusinessInputSchema,
  RunPsiForBusinessInputSchema,
  UpdateLocalMultichannelDraftInputSchema,
  ConfirmRestoreBackupInputSchema,
  CorrectManualReplyInputSchema,
  DecideWeightSuggestionInputSchema,
  ExecuteRetentionSweepInputSchema,
  ExecuteSingleDeletionInputSchema,
  LearningCampaignFilterInputSchema,
  OpenExternalWaMeInputSchema,
  QuickAddPresetServicesInputSchema,
  CreateCustomCategoryInputSchema,
  DirectUrlIntakeInputSchema,
  FindOrCreateNicheInputSchema,
  ParseNlSearchInputSchema,
  SaveSearchPresetInputSchema,
  SetSourceEnabledInputSchema,
  RecordManualReplyInputSchema,
  AuthorizeAutoSendInputSchema,
  SaveFollowUpSequenceInputSchema,
  SetGlobalSendingPausedInputSchema,
  SetGmailReadonlyOptInInputSchema,
} from './schemas';

function parseWithSchema<T>(schema: ZodType<T>, rawInput: unknown, actionLabel: string): T {
  const result = schema.safeParse(rawInput);
  if (!result.success) {
    const issue = result.error.issues[0];
    const pathText = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    throw new Error(
      `Invalid IPC payload for ${actionLabel}: ${pathText}${issue?.message ?? 'validation failed'}`,
    );
  }
  return result.data;
}

export function parseEnqueueDummyInput(rawInput: unknown): DummyJobPayload {
  return parseWithSchema(EnqueueDummyJobInputSchema, rawInput, 'enqueueDummy');
}

export function parseListJobsInput(rawInput: unknown): Required<ListJobsInput> {
  if (rawInput === undefined) {
    return { limit: 25 };
  }
  return parseWithSchema(ListJobsInputSchema, rawInput, 'listRecent');
}

export function parseCreateServiceInput(rawInput: unknown) {
  return parseWithSchema(CreateServiceInputSchema, rawInput, 'services.create');
}

export function parseUpdateServiceInput(rawInput: unknown) {
  return parseWithSchema(UpdateServiceInputSchema, rawInput, 'services.update');
}

export function parseSetServiceActiveInput(rawInput: unknown) {
  return parseWithSchema(SetServiceActiveInputSchema, rawInput, 'services.setActive');
}

export function parseCategoryCodeInput(rawInput: unknown) {
  return parseWithSchema(CategoryCodeInputSchema, rawInput, 'catalog.categoryCode');
}

export function parseValidatePlaybookInput(rawInput: unknown) {
  return parseWithSchema(ValidatePlaybookInputSchema, rawInput, 'catalog.validatePlaybook');
}

export function parseUpdatePlaybookInput(rawInput: unknown) {
  return parseWithSchema(UpdatePlaybookInputSchema, rawInput, 'catalog.updatePlaybook');
}

export function parseIdInput(rawInput: unknown, actionLabel = 'id') {
  return parseWithSchema(IdInputSchema, rawInput, actionLabel);
}

export function parseCreateCampaignInput(rawInput: unknown) {
  return parseWithSchema(CreateCampaignInputSchema, rawInput, 'campaigns.create');
}

export function parseUpdateCampaignInput(rawInput: unknown) {
  return parseWithSchema(UpdateCampaignInputSchema, rawInput, 'campaigns.update');
}

export function parseDuplicateCampaignInput(rawInput: unknown) {
  return parseWithSchema(DuplicateCampaignInputSchema, rawInput, 'campaigns.duplicate');
}

export function parseCreateTemplateInput(rawInput: unknown) {
  return parseWithSchema(CreateTemplateInputSchema, rawInput, 'templates.create');
}

export function parseUpdateTemplateInput(rawInput: unknown) {
  return parseWithSchema(UpdateTemplateInputSchema, rawInput, 'templates.update');
}

export function parseDuplicateTemplateInput(rawInput: unknown) {
  return parseWithSchema(DuplicateTemplateInputSchema, rawInput, 'templates.duplicate');
}

export function parseCreateCampaignFromTemplateInput(rawInput: unknown) {
  return parseWithSchema(
    CreateCampaignFromTemplateInputSchema,
    rawInput,
    'templates.createCampaignFromTemplate',
  );
}

export function parseUpdateProfileInput(rawInput: unknown) {
  return parseWithSchema(ProfileSettingsSchema, rawInput, 'settings.updateProfile');
}

// Phase 2 IPC parsers --------------------------------------------------------

export function parseCampaignIdInput(rawInput: unknown, actionLabel = 'discovery') {
  return parseWithSchema(CampaignIdInputSchema, rawInput, actionLabel);
}

export function parseValidateCsvMappingInput(rawInput: unknown) {
  return parseWithSchema(ValidateCsvMappingInputSchema, rawInput, 'imports.validateCsvMapping');
}

export function parseConfirmCsvImportInput(rawInput: unknown) {
  return parseWithSchema(ConfirmCsvImportInputSchema, rawInput, 'imports.confirmCsvImport');
}

export function parseManualBusinessInput(rawInput: unknown) {
  return parseWithSchema(ManualBusinessInputSchema, rawInput, 'imports.manualCreate');
}

export function parseListBusinessesInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return ListBusinessesInputSchema.parse({});
  }
  return parseWithSchema(ListBusinessesInputSchema, rawInput, 'businesses.list');
}

export function parseListMergeCandidatesInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return ListMergeCandidatesInputSchema.parse({});
  }
  return parseWithSchema(ListMergeCandidatesInputSchema, rawInput, 'entities.listMergeCandidates');
}

export function parseConfirmMergeInput(rawInput: unknown) {
  return parseWithSchema(ConfirmMergeInputSchema, rawInput, 'entities.confirmMerge');
}

export function parseRejectMergeCandidateInput(rawInput: unknown) {
  return parseWithSchema(RejectMergeCandidateInputSchema, rawInput, 'entities.rejectCandidate');
}

export function parseReverseMergeInput(rawInput: unknown) {
  return parseWithSchema(ReverseMergeInputSchema, rawInput, 'entities.reverseMerge');
}

export function parseAreaResolveInput(rawInput: unknown) {
  return parseWithSchema(AreaResolveInputSchema, rawInput, 'areas.resolve');
}

export function parseSaveManualAreaInput(rawInput: unknown) {
  return parseWithSchema(SaveManualAreaInputSchema, rawInput, 'areas.saveManual');
}

export function parseRegisterLocalExtractInput(rawInput: unknown) {
  return parseWithSchema(RegisterLocalExtractInputSchema, rawInput, 'extracts.registerLocal');
}

export function parseRefreshRemoteExtractInput(rawInput: unknown) {
  return parseWithSchema(RefreshRemoteExtractInputSchema, rawInput, 'extracts.refreshRemote');
}

export function parseGovernorSettingsInput(rawInput: unknown) {
  return parseWithSchema(GovernorSettingsInputSchema, rawInput, 'governor.updateSettings');
}

// Phase 3 IPC parsers --------------------------------------------------------

export function parseStartCampaignResearchInput(rawInput: unknown) {
  return parseWithSchema(StartCampaignResearchInputSchema, rawInput, 'research.startCampaign');
}

export function parseResearchBusinessInput(rawInput: unknown) {
  return parseWithSchema(ResearchBusinessInputSchema, rawInput, 'research.researchBusiness');
}

export function parseAddManualNoteInput(rawInput: unknown) {
  return parseWithSchema(AddManualNoteInputSchema, rawInput, 'research.addManualNote');
}

export function parseFactDecisionInput(rawInput: unknown) {
  return parseWithSchema(FactDecisionInputSchema, rawInput, 'research.setFactDecision');
}

export function parseWebsiteOverrideInput(rawInput: unknown) {
  return parseWithSchema(WebsiteManualOverrideInputSchema, rawInput, 'research.setWebsiteOverride');
}

export function parseContactDecisionInput(rawInput: unknown) {
  return parseWithSchema(ContactDecisionInputSchema, rawInput, 'research.setContactDecision');
}

export function parseListResearchSummariesInput(rawInput: unknown) {
  return parseWithSchema(ListResearchSummariesInputSchema, rawInput, 'research.listSummaries');
}

// Phase 4 IPC parsers --------------------------------------------------------

export function parseRunCampaignIntelInput(rawInput: unknown) {
  return parseWithSchema(RunCampaignIntelInputSchema, rawInput, 'intel.runCampaign');
}

export function parseRunBusinessIntelInput(rawInput: unknown) {
  return parseWithSchema(RunBusinessIntelInputSchema, rawInput, 'intel.runBusiness');
}

export function parseGetBusinessIntelBundleInput(rawInput: unknown) {
  return parseWithSchema(
    GetBusinessIntelBundleInputSchema,
    rawInput,
    'intel.getBusinessBundle',
  );
}

export function parseListProspectsInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return ListProspectsInputSchema.parse({});
  }
  return parseWithSchema(ListProspectsInputSchema, rawInput, 'intel.listProspects');
}

// Phase 5 IPC parsers --------------------------------------------------------

export function parseAiSettingsUpdateInput(rawInput: unknown) {
  return parseWithSchema(AiSettingsUpdateInputSchema, rawInput, 'ai.updateSettings');
}

export function parseGroqSettingsUpdateInput(rawInput: unknown) {
  return parseWithSchema(GroqSettingsUpdateInputSchema, rawInput, 'ai.updateGroqSettings');
}

export function parseGmailConfigConnectInput(rawInput: unknown) {
  return parseWithSchema(GmailConfigConnectInputSchema, rawInput, 'gmail.connect');
}

export function parseOutreachLimitsUpdateInput(rawInput: unknown) {
  return parseWithSchema(OutreachLimitsUpdateInputSchema, rawInput, 'outreach.updateLimits');
}

export function parseGenerateBusinessDraftInput(rawInput: unknown) {
  return parseWithSchema(GenerateBusinessDraftInputSchema, rawInput, 'drafts.generateBusiness');
}

export function parseGenerateBatchDraftsInput(rawInput: unknown) {
  return parseWithSchema(GenerateBatchDraftsInputSchema, rawInput, 'drafts.generateBatch');
}

export function parseListOutboxInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return ListOutboxInputSchema.parse({});
  }
  return parseWithSchema(ListOutboxInputSchema, rawInput, 'drafts.listOutbox');
}

export function parseUpdateDraftContentInput(rawInput: unknown) {
  return parseWithSchema(UpdateDraftContentInputSchema, rawInput, 'drafts.updateContent');
}

export function parseSetClaimDecisionInput(rawInput: unknown) {
  return parseWithSchema(SetClaimDecisionInputSchema, rawInput, 'drafts.setClaimDecision');
}

export function parseRequestSendConfirmationInput(rawInput: unknown) {
  return parseWithSchema(
    RequestSendConfirmationInputSchema,
    rawInput,
    'drafts.requestSendConfirmation',
  );
}

export function parseConfirmSendDraftInput(rawInput: unknown) {
  return parseWithSchema(ConfirmSendDraftInputSchema, rawInput, 'drafts.confirmSend');
}

export function parseAddSuppressionInput(rawInput: unknown) {
  return parseWithSchema(AddSuppressionInputSchema, rawInput, 'suppression.add');
}

export function parseRemoveSuppressionInput(rawInput: unknown) {
  return parseWithSchema(RemoveSuppressionInputSchema, rawInput, 'suppression.remove');
}

// Phase 6 IPC parsers --------------------------------------------------------

export function parseCrmGetTimelineInput(rawInput: unknown) {
  return parseWithSchema(CrmGetTimelineInputSchema, rawInput, 'crm.getTimeline');
}

export function parseCrmTransitionStageInput(rawInput: unknown) {
  return parseWithSchema(CrmTransitionStageInputSchema, rawInput, 'crm.transitionStage');
}

export function parseCrmAddNoteInput(rawInput: unknown) {
  return parseWithSchema(CrmAddNoteInputSchema, rawInput, 'crm.addNote');
}

export function parseCrmCreateReminderInput(rawInput: unknown) {
  return parseWithSchema(CrmCreateReminderInputSchema, rawInput, 'reminders.create');
}

export function parseCrmCompleteReminderInput(rawInput: unknown) {
  return parseWithSchema(CrmCompleteReminderInputSchema, rawInput, 'reminders.complete');
}

export function parseCrmRescheduleReminderInput(rawInput: unknown) {
  return parseWithSchema(CrmRescheduleReminderInputSchema, rawInput, 'reminders.reschedule');
}

export function parseCrmCancelReminderInput(rawInput: unknown) {
  return parseWithSchema(CrmCancelReminderInputSchema, rawInput, 'reminders.cancel');
}

export function parseInsightsDashboardInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return InsightsDashboardInputSchema.parse({});
  }
  return parseWithSchema(InsightsDashboardInputSchema, rawInput, 'insights.getDashboard');
}

export function parseExportProspectsInput(rawInput: unknown) {
  return parseWithSchema(ExportProspectsInputSchema, rawInput, 'exports.exportProspects');
}

// Phase 6b IPC parsers -------------------------------------------------------

export function parseDailyLeadDropConfigUpdateInput(rawInput: unknown) {
  return parseWithSchema(DailyLeadDropConfigUpdateSchema, rawInput, 'daily.updateConfig');
}

export function parseDailyRunTriggerInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return DailyRunTriggerInputSchema.parse({});
  }
  return parseWithSchema(DailyRunTriggerInputSchema, rawInput, 'daily.triggerNow');
}

export function parseMarketCellCreateInput(rawInput: unknown) {
  return parseWithSchema(MarketCellCreateInputSchema, rawInput, 'markets.create');
}

export function parseMarketCellToggleInput(rawInput: unknown) {
  return parseWithSchema(MarketCellToggleInputSchema, rawInput, 'markets.toggle');
}

export function parseMarketCellDeleteInput(rawInput: unknown) {
  return parseWithSchema(MarketCellDeleteInputSchema, rawInput, 'markets.delete');
}

export function parseMarketCellReorderInput(rawInput: unknown) {
  return parseWithSchema(MarketCellReorderInputSchema, rawInput, 'markets.reorder');
}

export function parseCountryCompliancePolicyUpdateInput(rawInput: unknown) {
  return parseWithSchema(
    CountryCompliancePolicyUpdateSchema,
    rawInput,
    'compliance.updatePolicy',
  );
}

export function parseAuthorizeScheduledSendInput(rawInput: unknown) {
  return parseWithSchema(
    AuthorizeScheduledSendInputSchema,
    rawInput,
    'scheduledSend.authorize',
  );
}

export function parseListScheduledSendsInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return ListScheduledSendsInputSchema.parse({});
  }
  return parseWithSchema(ListScheduledSendsInputSchema, rawInput, 'scheduledSend.list');
}

export function parseScheduledSendCancelInput(rawInput: unknown) {
  return parseWithSchema(ScheduledSendCancelInputSchema, rawInput, 'scheduledSend.cancel');
}

export function parseGrantCountryLeadExceptionInput(rawInput: unknown) {
  return parseWithSchema(
    GrantCountryLeadExceptionInputSchema,
    rawInput,
    'compliance.grantException',
  );
}

export function parseRevokeCountryLeadExceptionInput(rawInput: unknown) {
  return parseWithSchema(
    RevokeCountryLeadExceptionInputSchema,
    rawInput,
    'compliance.revokeException',
  );
}

export function parseSetBusinessLegalVerificationInput(rawInput: unknown) {
  return parseWithSchema(
    SetBusinessLegalVerificationInputSchema,
    rawInput,
    'businesses.setLegalVerification',
  );
}

// Phase 7 IPC parsers --------------------------------------------------------

export function parseRunPsiForBusinessInput(rawInput: unknown) {
  return parseWithSchema(RunPsiForBusinessInputSchema, rawInput, 'research.runPsiForBusiness');
}

export function parseRunJsRenderForBusinessInput(rawInput: unknown) {
  return parseWithSchema(
    RunJsRenderForBusinessInputSchema,
    rawInput,
    'research.runJsRenderForBusiness',
  );
}

export function parseDeleteScreenshotArtifactInput(rawInput: unknown) {
  return parseWithSchema(
    DeleteScreenshotArtifactInputSchema,
    rawInput,
    'research.deleteScreenshotArtifact',
  );
}

export function parseReadArtifactDataUrlInput(rawInput: unknown) {
  return parseWithSchema(
    ReadArtifactDataUrlInputSchema,
    rawInput,
    'research.readArtifactDataUrl',
  );
}

export function parseGenerateMultichannelDraftInput(rawInput: unknown) {
  return parseWithSchema(
    GenerateMultichannelDraftInputSchema,
    rawInput,
    'drafts.generateMultichannel',
  );
}

export function parseUpdateLocalMultichannelDraftInput(rawInput: unknown) {
  return parseWithSchema(
    UpdateLocalMultichannelDraftInputSchema,
    rawInput,
    'drafts.updateLocalMultichannel',
  );
}

export function parseExportMiniAuditPdfInput(rawInput: unknown) {
  return parseWithSchema(ExportMiniAuditPdfInputSchema, rawInput, 'exports.miniAuditPdf');
}

export function parseGeneratePreviewMockupInput(rawInput: unknown) {
  return parseWithSchema(GeneratePreviewMockupInputSchema, rawInput, 'mockups.generate');
}

export function parseMarkMockupReviewedInput(rawInput: unknown) {
  return parseWithSchema(MarkMockupReviewedInputSchema, rawInput, 'mockups.markReviewed');
}

export function parseOllamaSettingsUpdateInput(rawInput: unknown) {
  return parseWithSchema(
    OllamaSettingsUpdateInputSchema,
    rawInput,
    'ai.updateOllamaSettings',
  );
}

export function parsePsiSettingsUpdateInput(rawInput: unknown) {
  return parseWithSchema(
    PsiSettingsUpdateInputSchema,
    rawInput,
    'research.updatePsiSettings',
  );
}

// Phase 8 IPC parsers --------------------------------------------------------

export function parseRecordManualReplyInput(rawInput: unknown) {
  return parseWithSchema(RecordManualReplyInputSchema, rawInput, 'crm.recordReply');
}

export function parseCorrectManualReplyInput(rawInput: unknown) {
  return parseWithSchema(CorrectManualReplyInputSchema, rawInput, 'crm.correctReply');
}

export function parseLearningCampaignFilterInput(rawInput: unknown) {
  if (rawInput === undefined) {
    return LearningCampaignFilterInputSchema.parse({});
  }
  return parseWithSchema(LearningCampaignFilterInputSchema, rawInput, 'learning.filter');
}

export function parseDecideWeightSuggestionInput(rawInput: unknown) {
  return parseWithSchema(
    DecideWeightSuggestionInputSchema,
    rawInput,
    'learning.decideSuggestion',
  );
}

export function parseConfirmRestoreBackupInput(rawInput: unknown) {
  return parseWithSchema(
    ConfirmRestoreBackupInputSchema,
    rawInput,
    'maintenance.confirmRestoreBackup',
  );
}

export function parseExecuteRetentionSweepInput(rawInput: unknown) {
  return parseWithSchema(
    ExecuteRetentionSweepInputSchema,
    rawInput,
    'maintenance.executeRetentionSweep',
  );
}

export function parseExecuteSingleDeletionInput(rawInput: unknown) {
  return parseWithSchema(
    ExecuteSingleDeletionInputSchema,
    rawInput,
    'maintenance.executeSingleDeletion',
  );
}

export function parseOpenExternalWaMeInput(rawInput: unknown) {
  return parseWithSchema(OpenExternalWaMeInputSchema, rawInput, 'app.openExternalWaMe');
}

export function parseQuickAddPresetServicesInput(rawInput: unknown) {
  return parseWithSchema(
    QuickAddPresetServicesInputSchema,
    rawInput,
    'services.quickAddPresets',
  );
}

export function parseCreateCustomCategoryInput(rawInput: unknown) {
  return parseWithSchema(
    CreateCustomCategoryInputSchema,
    rawInput,
    'catalog.createCustomCategory',
  );
}

export function parseFindOrCreateNicheInput(rawInput: unknown) {
  return parseWithSchema(FindOrCreateNicheInputSchema, rawInput, 'catalog.findOrCreateNiche');
}

export function parseSetSourceEnabledInput(rawInput: unknown) {
  return parseWithSchema(SetSourceEnabledInputSchema, rawInput, 'sources.setEnabled');
}

export function parseNlSearchInput(rawInput: unknown) {
  return parseWithSchema(ParseNlSearchInputSchema, rawInput, 'search.parseNlQuery');
}

export function parseDirectUrlIntakeInput(rawInput: unknown) {
  return parseWithSchema(DirectUrlIntakeInputSchema, rawInput, 'imports.directUrlIntake');
}

export function parseSaveSearchPresetInput(rawInput: unknown) {
  return parseWithSchema(SaveSearchPresetInputSchema, rawInput, 'search.savePreset');
}

export function parseSetGlobalSendingPausedInput(rawInput: unknown) {
  return parseWithSchema(
    SetGlobalSendingPausedInputSchema,
    rawInput,
    'outreach.setGlobalPause',
  );
}

export function parseSetGmailReadonlyOptInInput(rawInput: unknown) {
  return parseWithSchema(
    SetGmailReadonlyOptInInputSchema,
    rawInput,
    'gmail.setReadonlyOptIn',
  );
}

export function parseAuthorizeAutoSendInput(rawInput: unknown) {
  return parseWithSchema(AuthorizeAutoSendInputSchema, rawInput, 'outreach.authorizeAutoSend');
}

export function parseSaveFollowUpSequenceInput(rawInput: unknown) {
  return parseWithSchema(
    SaveFollowUpSequenceInputSchema,
    rawInput,
    'outreach.saveFollowUpSequence',
  );
}

