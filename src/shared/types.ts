import type { DiscoverySourceCode } from '../core/discovery/types';

export interface BusinessRecord {
  id: string;
  displayName: string;
  nameNorm: string;
  categoryCode: string;
  lat: number | null;
  lon: number | null;
  geohash7: string | null;
  addressJson: string;
  city: string | null;
  state: string | null;
  countryCode: string | null;
  primaryPhoneE164: string | null;
  primaryPhoneRaw: string | null;
  registrableDomain: string | null;
  websiteRaw: string | null;
  emailRaw: string | null;
  notes: string | null;
  status: string;
  doNotContact: boolean;
  mergedIntoId: string | null;
  lostReason?: string | null;
  lostAt?: string | null;
  crmStageUpdatedAt?: string | null;
  ianaTimezone?: string | null;
  timezoneConfidence?: 'high' | 'unknown';
  timezoneSource?: 'tz_lookup' | 'human_entered' | 'unknown' | null;
  entityLegalKind?: 'company' | 'sole_trader' | 'unknown';
  entityLegalVerifiedByHuman?: boolean;
  entityLegalVerifiedAt?: string | null;
  entityLegalVerificationNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessSourceProvenance {
  rawRecordId: string;
  sourceCode: DiscoverySourceCode;
  sourceRef: string;
  sourceLicence: string;
  recordLicence: string | null;
  attributionText: string;
  matchMethod: string;
  matchConfidence: number;
  payloadJson: string;
  fetchedAt: string;
}

export interface BusinessDetailsRecord {
  business: BusinessRecord;
  sources: BusinessSourceProvenance[];
  mergedChildren: BusinessRecord[];
}

export interface BatchIngestStats {
  retrieved: number;
  created: number;
  duplicatesLinked: number;
  mergeReviewQueued: number;
  skipped: number;
}

export type ExtractSourceCode = 'overture' | 'foursquare_os';
export type ExtractStatus = 'pending' | 'ready' | 'failed' | 'evicted';

export interface DatasetExtractRecord {
  id: string;
  sourceCode: ExtractSourceCode;
  releaseVersion: string;
  regionKey: string;
  localPath: string;
  fileSizeBytes: number;
  checksum: string | null;
  licenceMetadata: string;
  status: ExtractStatus;
  lastRefreshAttempt: string | null;
  lastError: string | null;
  downloadedAt: string | null;
  lastUsedAt: string | null;
}

export type DiscoveryStage =
  | 'validate'
  | 'resolve_area'
  | 'overture_query'
  | 'fsq_query'
  | 'osm_topup'
  | 'wikidata_query'
  | 'qualify_batch'
  | 'completed';

export type DiscoveryRunState =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface SourceCoverageStats {
  retrieved: number;
  qualified: number;
  status: string;
}

export interface ExtendedCategoryRecord {
  code: string;
  name: string;
  description: string;
  active: boolean;
  osmTags: string[];
  source: 'built_in' | 'custom';
  overtureTerms: string[];
  fsqTerms: string[];
  wikidataTerms: string[];
}

export interface SourceHealthRecord {
  sourceCode: string;
  displayName: string;
  enabled: boolean;
  status: 'healthy' | 'degraded' | 'unavailable' | 'needs_setup' | 'disabled' | 'unknown';
  licenceLabel: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface AutoSendAuthorizationDto {
  id: string;
  campaignId: string;
  enabled: boolean;
  suspendedReason: string | null;
  policySnapshot: {
    campaignId: string;
    minScore: number;
    websiteFilters: string[];
    requireVerifiedEmail: boolean;
    allowedCountries: string[];
    dailyCap: number;
    minSpacingSeconds: number;
    profileFooterHash: string;
    campaignConfigHash: string;
  };
  policySnapshotHash: string;
  testBatchRequiredCount: number;
  testBatchReviewedCount: number;
  testBatchApproved: boolean;
  authorizedByHumanAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutoSendExecutionLogDto {
  id: string;
  authorizationId: string;
  campaignId: string;
  businessId: string;
  businessName?: string;
  draftId: string | null;
  sequenceStep: number;
  decision: 'sent' | 'queued_window' | 'held_manual' | 'skipped' | 'suspended';
  reason: string;
  executedAt: string;
}

export interface FollowUpStepDto {
  stepNumber: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
}

export interface FollowUpSequenceDto {
  id: string;
  campaignId: string;
  name: string;
  steps: FollowUpStepDto[];
  approvedHash: string;
  approvedByHumanAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FollowUpEnrollmentDto {
  id: string;
  sequenceId: string;
  businessId: string;
  campaignId: string;
  currentStep: number;
  nextSendAt: string | null;
  status:
    | 'active'
    | 'paused'
    | 'completed'
    | 'stopped_reply'
    | 'stopped_unsubscribe'
    | 'stopped_dnc'
    | 'stopped_pause';
  lastSentDraftId: string | null;
  stoppedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutoSendCampaignStatusDto {
  campaignId: string;
  globalPaused: boolean;
  currentPolicyHash: string;
  approvedDraftsCount: number;
  sentMessagesCount: number;
  authorization: AutoSendAuthorizationDto | null;
  logs: AutoSendExecutionLogDto[];
  sequence: FollowUpSequenceDto | null;
  enrollments: FollowUpEnrollmentDto[];
}

export interface DiscoveryCheckpoint {
  stage: DiscoveryStage;
  categoryIndex: number;
  overtureOffset: number;
  fsqOffset: number;
  osmDoneCategories: string[];
  wikidataDoneCategories?: string[];
  overtureStatus: 'pending' | 'ready' | 'skipped_no_extract' | 'failed';
  fsqStatus: 'pending' | 'ready' | 'skipped_no_extract' | 'failed';
  osmStatus: 'pending' | 'ready' | 'skipped_no_email' | 'failed';
  wikidataStatus?: 'pending' | 'ready' | 'skipped_disabled' | 'failed';
}

export interface DiscoveryCounters {
  retrieved: number;
  created: number;
  duplicates: number;
  mergeReviews: number;
  skipped: number;
  failedRequests: number;
}

export interface DiscoveryRunRecord {
  id: string;
  campaignId: string;
  jobId: string | null;
  state: DiscoveryRunState;
  currentStage: DiscoveryStage;
  checkpoint: DiscoveryCheckpoint;
  counters: DiscoveryCounters;
  qualifiedMatchedCount: number;
  rawCheckedCount: number;
  sourceCoverage: Record<string, SourceCoverageStats>;
  lastError: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface CampaignEventRecord {
  id: string;
  campaignId: string;
  level: 'info' | 'warn' | 'error';
  stage: string;
  message: string;
  createdAt: string;
}

export interface MergeCandidateItem {
  id: string;
  matchMethod: string;
  similarityScore: number | null;
  distanceMeters: number | null;
  status: 'pending' | 'merged' | 'rejected';
  createdAt: string;
  decidedAt: string | null;
  existing: BusinessDetailsRecord;
  candidate: BusinessDetailsRecord;
}

export type SharedWebsiteClassification =
  | 'CONFIRMED_OFFICIAL_WEBSITE'
  | 'WEBSITE_FOUND_BUT_UNVERIFIED'
  | 'WEBSITE_INACCESSIBLE'
  | 'WEBSITE_POSSIBLY_OUTDATED'
  | 'NO_WEBSITE_FOUND'
  | 'INSUFFICIENT_EVIDENCE';

export type SharedWebsiteSourceOrigin =
  | 'osm_tag'
  | 'discovery_raw'
  | 'email_domain'
  | 'social_link'
  | 'candidate_probe'
  | 'ct_log'
  | 'human_entered';

export type SharedEvidenceKind =
  | 'http_check'
  | 'html_signal'
  | 'dns_mx'
  | 'ct_lookup'
  | 'osm_tag'
  | 'manual_note'
  | 'psi_mobile'
  | 'detector'
  | 'js_render'
  | 'screenshot';

export type SharedDraftChannel = 'email' | 'whatsapp' | 'call';

export type SharedContactType =
  | 'email'
  | 'phone'
  | 'whatsapp'
  | 'social'
  | 'contact_page';

export type SharedVerificationLevel =
  | 'syntax_valid'
  | 'domain_exists'
  | 'mx_present'
  | 'published_on_official_site'
  | 'human_confirmed'
  | 'invalid';

export type SharedFactStatus = 'observed' | 'verified' | 'superseded' | 'rejected';

export interface EvidenceRecord {
  id: string;
  businessId: string;
  kind: SharedEvidenceKind;
  url: string | null;
  observedAt: string;
  valueJson: string;
  artifactPath: string | null;
  collectorVersion: string;
}

export interface WebsiteRecord {
  id: string;
  businessId: string;
  url: string;
  domain: string;
  sourceOrigin: SharedWebsiteSourceOrigin;
  classification: SharedWebsiteClassification;
  ownershipScore: number;
  ownershipSignalsJson: string;
  httpStatus: number | null;
  finalUrl: string | null;
  attemptCount: number;
  lastTargetFailureAt: string | null;
  nextRecheckAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactPointRecord {
  id: string;
  businessId: string;
  type: SharedContactType;
  value: string;
  valueNorm: string;
  sourceEvidenceId: string | null;
  verificationLevel: SharedVerificationLevel;
  isPrimary: boolean;
  suppressed: boolean;
  personName?: string | null;
  roleDesignation?: string | null;
  sourceUrl?: string | null;
  collectedAt?: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FactRecord {
  id: string;
  businessId: string;
  key: string;
  valueJson: string;
  status: SharedFactStatus;
  evidenceIdsJson: string;
  confirmedBy: 'rule' | 'human';
  sourceRank: number;
  supersededById: string | null;
  hasConflict: boolean;
  createdAt: string;
}

export interface BusinessResearchBundle {
  businessId: string;
  overallClassification: SharedWebsiteClassification;
  displayStatusText: string;
  websites: WebsiteRecord[];
  contacts: ContactPointRecord[];
  evidence: EvidenceRecord[];
  facts: FactRecord[];
  conflictKeys: string[];
  staleFactCount: number;
}

export interface BusinessResearchSummaryItem {
  businessId: string;
  classification: SharedWebsiteClassification;
  websiteUrl: string | null;
  verifiedEmail: string | null;
  bestPhone: string | null;
  hasConflicts: boolean;
}

export interface ResearchProgressEvent {
  campaignId?: string;
  businessId?: string;
  processed: number;
  total: number;
  status: 'queued' | 'running' | 'completed' | 'failed';
  message?: string;
}

// Phase 4: Opportunities & Deterministic Lead Scoring

export type SharedOpportunityConfidence = 'low' | 'med' | 'high';

export interface OpportunityMissingInfoItem {
  field: string;
  label: string;
  reason: string;
  category: 'fact_missing' | 'website_unconfirmed' | 'contact_missing' | 'address_incomplete';
}

export interface OpportunityRecord {
  id: string;
  businessId: string;
  serviceId: string | null;
  serviceCode: string | null;
  serviceName: string | null;
  code: string;
  title: string;
  problemText: string;
  evidenceFactIds: string[];
  evidenceIds: string[];
  inferred: boolean;
  confidence: SharedOpportunityConfidence;
  confidenceReason: string;
  missingInfo: OpportunityMissingInfoItem[];
  angle: string;
  playbookCategory: string;
  playbookVersion: number;
  status: 'active' | 'superseded';
  inputFingerprint: string;
  createdAt: string;
  updatedAt: string;
}

export type SharedScoreComponentKey =
  | 'service_fit'
  | 'website_opportunity'
  | 'contact_quality'
  | 'research_completeness'
  | 'legitimacy'
  | 'geographic_fit';

export interface ScoreComponentItem {
  key: SharedScoreComponentKey;
  label: string;
  normalizedValue: number;
  weight: number;
  contribution: number;
  reason: string;
  supportingRef: string | null;
  missingInfo: string[];
}

export interface ScoreRecord {
  id: string;
  businessId: string;
  campaignId: string | null;
  total: number;
  displayedTotal: number;
  components: ScoreComponentItem[];
  weightsVersion: string;
  inputFingerprint: string;
  isCurrent: boolean;
  computedAt: string;
}

export interface BusinessIntelBundle {
  businessId: string;
  opportunities: OpportunityRecord[];
  currentScore: ScoreRecord | null;
  scoreHistory: ScoreRecord[];
}

export interface ProspectListItem {
  business: BusinessRecord;
  websiteClassification: SharedWebsiteClassification | null;
  websiteUrl: string | null;
  bestContactValue: string | null;
  bestContactType: SharedContactType | null;
  bestContactVerification: SharedVerificationLevel | null;
  topOpportunityCode: string | null;
  topOpportunityTitle: string | null;
  topOpportunityConfidence: SharedOpportunityConfidence | null;
  topOpportunityInferred: boolean | null;
  scoreTotal: number | null;
  scoreDisplayed: number | null;
  scoreWeightsVersion: string | null;
  scoreSummaryReason: string | null;
  stage: string | null;
}

export interface ProspectListResult {
  items: ProspectListItem[];
  totalCount: number;
}

export interface ScoringProgressEvent {
  campaignId?: string;
  businessId?: string;
  stage: 'opportunity.match' | 'scoring.run';
  processed: number;
  total: number;
  status: 'queued' | 'running' | 'completed' | 'failed';
  message?: string;
}

// Phase 5: AI Outreach Drafts, Claim Validation, Approval, Suppression & Gmail

export type SharedDraftStatus =
  | 'GENERATING'
  | 'DRAFT'
  | 'AWAITING_APPROVAL'
  | 'REJECTED'
  | 'APPROVED'
  | 'SENDING'
  | 'FAILED'
  | 'SENT';

export type SharedSuppressionReason = 'opt_out' | 'bounce' | 'manual' | 'complaint';

export interface AiProviderStatusDto {
  provider: 'gemini' | 'groq' | 'ollama' | 'template_only';
  model: string;
  hasApiKey: boolean;
  safeStorageAvailable: boolean;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface GroqSettingsStatusDto {
  enabled: boolean;
  model: string;
  supportedModels: readonly string[];
  hasApiKey: boolean;
  safeStorageAvailable: boolean;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface GmailStatusDto {
  connected: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  clientId: string;
  senderEmail: string | null;
  scope: string | null;
  safeStorageAvailable: boolean;
  needsReauth: boolean;
  lastError: string | null;
}

export interface OutreachLimitsDto {
  dailySendCap: number;
  minSendIntervalSeconds: number;
  allowedCountries: string[];
  sendsToday: number;
  sendsRemainingToday: number;
  lastSentAt: string | null;
}

export interface DraftClaimRecord {
  id: string;
  draftId: string;
  text: string;
  factId: string;
  approved: boolean;
  createdAt: string;
  factKey?: string;
  factValueJson?: string;
  factStatus?: SharedFactStatus;
  factConfirmedBy?: 'rule' | 'human';
  factCreatedAt?: string;
  evidenceIdsJson?: string;
  isStaleOver30Days?: boolean;
}

export interface DraftLintIssue {
  code: string;
  message: string;
  location?: string;
  factId?: string;
}

export interface DraftLintResult {
  passed: boolean;
  errors: DraftLintIssue[];
  warnings: DraftLintIssue[];
}

export interface DraftRecord {
  id: string;
  businessId: string;
  opportunityId: string | null;
  contactPointId: string | null;
  channel: SharedDraftChannel;
  tone: string;
  language: string;
  subject: string;
  body: string;
  bodyHtml: string;
  aiConclusionId: string | null;
  status: SharedDraftStatus;
  approvedAt: string | null;
  contentHash: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SendAttemptRecord {
  id: string;
  draftId: string;
  idempotencyKey: string;
  state: 'locked' | 'sent' | 'failed';
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OutboundMessageRecord {
  id: string;
  draftId: string;
  businessId: string;
  contactPointId: string;
  toAddress: string;
  recipientDomain: string;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  sentAt: string;
  direction: 'out' | 'in';
}

export interface SuppressionRecord {
  id: string;
  valueNorm: string;
  entityType: 'email' | 'domain' | 'phone';
  reason: SharedSuppressionReason;
  sourceRef: string | null;
  createdAt: string;
}

export interface OutboxRowItem {
  draft: DraftRecord;
  businessName: string;
  businessCountryCode: string | null;
  recipientEmail: string | null;
  contactVerificationLevel: SharedVerificationLevel | null;
  opportunityTitle: string | null;
  opportunityConfidence: SharedOpportunityConfidence | null;
  claims: DraftClaimRecord[];
  lint: DraftLintResult;
  alreadyContacted90Days: boolean;
  recentContactSentAt: string | null;
  suppressedReason: SharedSuppressionReason | null;
  outboundMessage: OutboundMessageRecord | null;
  latestSendAttempt: SendAttemptRecord | null;
  scheduledSend?: ScheduledSendRecord | null;
  complianceStatus?: {
    countryCode: string | null;
    tier: 'allow_default' | 'manual_approval' | 'excluded' | 'unknown';
    allowedToSend: boolean;
    requiresManualReview: boolean;
    reason: string | null;
  };
}

// Phase 6b: Daily Lead Drop, Market Rotation, Country Compliance & Scheduled Send Windows

export type ScheduledSendStatus =
  | 'queued'
  | 'blocked_manual_review'
  | 'invalidated'
  | 'sending'
  | 'sent'
  | 'cancelled'
  | 'failed';

export interface ScheduledSendRecord {
  id: string;
  draftId: string;
  businessId: string;
  businessName?: string;
  recipientTimezone: string | null;
  timezoneConfidence: 'high' | 'unknown';
  status: ScheduledSendStatus;
  nextWindowStartUtc: string | null;
  nextWindowEndUtc: string | null;
  approvedContentHash: string;
  authorizedContactPointId: string | null;
  authorizedToEmail: string;
  authorizedCountryCode: string;
  authorizedCountryPolicyTier: string;
  authorizedTimezone: string | null;
  authorizedLegalVerified: boolean;
  userConfirmedAt: string;
  invalidatedReason: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DailyLeadDropConfigDto {
  enabled: boolean;
  dailyQualifiedTarget: number;
  dailyDraftTarget: number;
  configuredExePath: string | null;
  lastSchedulerStatus: string | null;
  lastSchedulerError: string | null;
  lastSchedulerCheckedAt: string | null;
}

export interface DailyRunRecordDto {
  id: string;
  runDateLocal: string;
  triggerSource: 'task_scheduler' | 'manual';
  status:
  | 'queued'
  | 'running'
  | 'paused_resource'
  | 'awaiting_drafts'
  | 'completed'
  | 'partial'
  | 'failed';
  freshDiscoveredCount: number;
  freshQualifiedCount: number;
  duplicatesSkippedCount: number;
  rejectedCount: number;
  draftsPreparedCount: number;
  draftsAwaitingApprovalCount: number;
  marketsProcessedCount: number;
  marketsSkippedCount: number;
  websiteResearchedCount?: number;
  contactsVerifiedCount?: number;
  notificationSentAt?: string | null;
  presetId?: string | null;
  rejectionBreakdown: Record<string, number>;
  quotaOrPowerNotice: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
}

export interface MarketRunLogDto {
  id: string;
  dailyRunId: string;
  marketCellId: string;
  countryCode: string;
  city: string;
  categoryCode: string;
  campaignId: string | null;
  outcome: 'processed' | 'skipped' | 'failed';
  skipOrErrorReason: string | null;
  rawFound: number;
  freshAdded: number;
  duplicatesSkipped: number;
  qualifiedCount: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface DailyLeadDropSummaryDto {
  config: DailyLeadDropConfigDto;
  schedulerStatus: {
    supported: boolean;
    packaged: boolean;
    taskName: string;
    registered: boolean;
    enabledInOs: boolean;
    registeredExePath: string | null;
    currentExePath: string;
    pathMatches: boolean;
    nextRunInfo: string | null;
    lastOsResult: string | null;
    error: string | null;
  };
  latestRun: DailyRunRecordDto | null;
  latestMarketLogs: MarketRunLogDto[];
  scheduledQueueCounts: {
    queued: number;
    blockedManualReview: number;
    invalidated: number;
    sent: number;
  };
}

export interface CountryLeadExceptionRecord {
  id: string;
  businessId: string;
  countryCode: string;
  policyTier: string;
  approvedByHuman: boolean;
  verificationNote: string;
  approvedAt: string;
}

export interface DailyProgressEvent {
  dailyRunId: string;
  status: DailyRunRecordDto['status'];
  freshDiscoveredCount: number;
  freshQualifiedCount: number;
  duplicatesSkippedCount: number;
  marketsProcessedCount: number;
  message?: string;
}

export interface DraftSendConfirmationTicket {
  draftId: string;
  contentHash: string;
  confirmToken: string;
  expiresAt: string;
  toAddress: string;
  subject: string;
  renderedPlainBody: string;
  renderedHtmlBody: string;
  alreadyContacted90Days: boolean;
  recentContactSentAt: string | null;
  sendsRemainingToday: number;
}

export interface DraftProgressEvent {
  campaignId?: string;
  businessId?: string;
  processed: number;
  total: number;
  status: 'queued' | 'running' | 'completed' | 'failed';
  usedFallback?: boolean;
  message?: string;
}

// Phase 6: CRM Stage Machine, Notes/Activities, Reminders, Export & Insights

export type SharedCrmStage =
  | 'Discovered'
  | 'Qualified'
  | 'Drafted'
  | 'Sent'
  | 'Replied'
  | 'Meeting'
  | 'Won'
  | 'Lost';

export type CrmStageTransitionSource =
  | 'user_manual'
  | 'system_draft'
  | 'system_gmail_send'
  | 'system_reopen'
  | 'system_reply_log'
  | 'migration_backfill';

export type CrmActivityType =
  | 'note'
  | 'stage_change'
  | 'reminder_created'
  | 'reminder_completed'
  | 'reminder_rescheduled'
  | 'reminder_cancelled'
  | 'draft_generated'
  | 'draft_approved'
  | 'email_sent'
  | 'marked_lost'
  | 'reopened'
  | 'reply'
  | 'reply_corrected'
  | 'retention_scrubbed';

export interface CrmStageHistoryRecord {
  id: string;
  businessId: string;
  fromStage: SharedCrmStage | null;
  toStage: SharedCrmStage;
  source: CrmStageTransitionSource;
  reason: string | null;
  createdAt: string;
}

export interface CrmActivityRecord {
  id: string;
  businessId: string;
  actorType: 'user' | 'system';
  type: CrmActivityType;
  title: string;
  body: string | null;
  metadataJson: string;
  dedupeKey: string | null;
  createdAt: string;
}

export interface CrmTimelineBundle {
  businessId: string;
  currentStage: SharedCrmStage;
  permittedNextStages: SharedCrmStage[];
  lostReason: string | null;
  lostAt: string | null;
  stageHistory: CrmStageHistoryRecord[];
  activities: CrmActivityRecord[];
  totalActivities: number;
}

export type CrmReminderBucket = 'overdue' | 'due_today' | 'upcoming' | 'completed' | 'cancelled';

export interface CrmReminderRecord {
  id: string;
  businessId: string;
  dueAt: string;
  note: string | null;
  status: 'pending' | 'completed' | 'cancelled';
  completedAt: string | null;
  cancelledAt: string | null;
  rescheduleCount: number;
  lastRescheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  businessName?: string;
  businessStage?: SharedCrmStage;
  businessCity?: string | null;
  businessCategoryCode?: string;
  bucket?: CrmReminderBucket;
}

export interface TodaySummaryDto {
  overdue: CrmReminderRecord[];
  dueToday: CrmReminderRecord[];
  upcoming: CrmReminderRecord[];
  dueCount: number;
  generatedAt: string;
}

export interface InsightsDashboardDto {
  campaignId: string | null;
  totalProspects: number;
  lostCount: number;
  funnelStages: Array<{
    stage: SharedCrmStage;
    reachedCount: number;
    currentCount: number;
    conversionFromPrevious: number | null;
  }>;
  currentStageCounts: Array<{
    stage: SharedCrmStage;
    count: number;
  }>;
  overallConversionRate: number | null;
  replyRateByCategory: Array<{
    categoryCode: string;
    sentCount: number;
    repliedCount: number;
    replyRate: number | null;
  }>;
  replyRateByAngle: Array<{
    angle: string;
    sentCount: number;
    repliedCount: number;
    replyRate: number | null;
  }>;
  scoreComparison: {
    repliedAvgScore: number | null;
    repliedCount: number;
    notRepliedAvgScore: number | null;
    notRepliedCount: number;
  };
  topLostReasons: Array<{
    reason: string;
    count: number;
  }>;
  metricDefinitions: {
    funnelRule: string;
    replyRateRule: string;
    scoreComparisonRule: string;
  };
}

export interface ExportProgressEvent {
  exportId: string;
  processed: number;
  total: number;
  stage: 'querying' | 'writing' | 'completed' | 'failed';
  message?: string;
}

export interface ExportResultDto {
  saved: boolean;
  cancelled?: boolean;
  fileName?: string;
  rowCount: number;
}

// Phase 7: Evidence Depth DTOs

export interface PsiResultDto {
  domain: string;
  requestedUrl: string;
  strategy: 'mobile';
  status: 'success' | 'failed' | 'rate_limited' | 'unavailable';
  performanceScore: number | null;
  metrics: {
    fcpMs?: number | null;
    lcpMs?: number | null;
    cls?: number | null;
    tbtMs?: number | null;
    speedIndexMs?: number | null;
  };
  evidenceId: string | null;
  fetchedAt: string;
  expiresAt: string;
  cached: boolean;
  errorMessage?: string | null;
}

export interface DetectorSignalHitDto {
  signal: string;
  sourceUrl: string;
  observedAt: string;
  detectorName: string;
  strength: 'strong' | 'moderate' | 'weak';
}

export interface DetectorCategoryResultDto {
  status: 'confirmed' | 'probable' | 'unknown' | 'not_detected' | 'confirmed_absent';
  detectedLabel: string | null;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  signals: DetectorSignalHitDto[];
}

export interface WebsiteDetectorsBundleDto {
  sourceUrl: string;
  observedAt: string;
  cms: DetectorCategoryResultDto;
  booking: DetectorCategoryResultDto;
  ecommerce: DetectorCategoryResultDto;
  payment: DetectorCategoryResultDto;
}

export interface PreviewMockupRecord {
  id: string;
  businessId: string;
  templateVersion: string;
  label: string;
  sourcedFields: Record<string, string | null>;
  artifactPath: string;
  reviewedByHuman: boolean;
  createdAt: string;
}

export interface OllamaSettingsStatusDto {
  enabled: boolean;
  endpoint: string;
  model: string;
  reachable: boolean;
  modelAvailable: boolean;
  availableModels: string[];
  resourceReady: boolean;
  resourceReason: string;
  lastTestStatus: 'untested' | 'ok' | 'error';
  lastTestMessage: string | null;
  lastTestedAt: string | null;
}

export interface PsiSettingsStatusDto {
  hasApiKey: boolean;
  safeStorageAvailable: boolean;
  autoRunOnOfficialSite: boolean;
}

// Phase 8: Reply Logging, Explainable Learning, Backup/Restore, Retention & Update Policy DTOs

export type ManualReplyOutcome =
  | 'interested'
  | 'not_interested'
  | 'meeting_requested'
  | 'asked_more_info'
  | 'not_now'
  | 'unsubscribe'
  | 'other';

export interface ReplyRecord {
  id: string;
  businessId: string;
  outboundMessageId: string;
  outcome: ManualReplyOutcome;
  replyDate: string;
  notes: string | null;
  status: 'active' | 'corrected';
  correctedFromId: string | null;
  supersededById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SentMessageForReplyDto {
  messageId: string;
  draftId: string;
  toAddress: string;
  sentAt: string;
  subject: string;
  activeReply: ReplyRecord | null;
}

export interface ScoringWeightsConfigDto {
  version: string;
  serviceFit: number;
  websiteOpportunity: number;
  contactQuality: number;
  researchCompleteness: number;
  legitimacy: number;
  geographicFit: number;
  insufficientEvidenceNormalizedValue: number;
}

export interface ScoringWeightsVersionRecord {
  version: string;
  weights: ScoringWeightsConfigDto;
  source: 'system_default' | 'learning_approved';
  suggestionId: string | null;
  approvedByHuman: boolean;
  approvedAt: string | null;
  createdAt: string;
}

export interface WeightSuggestionRecord {
  id: string;
  baseWeightsVersion: string;
  dimensionKey:
    | 'serviceFit'
    | 'websiteOpportunity'
    | 'contactQuality'
    | 'researchCompleteness'
    | 'legitimacy'
    | 'geographicFit';
  scopeLabel: string;
  currentWeight: number;
  suggestedWeight: number;
  proposedWeights: ScoringWeightsConfigDto;
  sampleSize: number;
  replyCount: number;
  replyRate: number;
  baselineReplyRate: number;
  reasonText: string;
  uncertaintyText: string;
  status: 'pending' | 'accepted' | 'rejected' | 'superseded';
  decidedWeightsVersion: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface LearningSegmentStatDto {
  key: string;
  sends: number;
  replies: number;
  positiveReplies: number;
  replyRate: number | null;
  positiveReplyRate: number | null;
  sufficientSample: boolean;
}

export interface LearningSummaryDto {
  ready: boolean;
  totalSends: number;
  requiredSends: number;
  totalReplies: number;
  baselineReplyRate: number | null;
  statusMessage: string;
  activeWeights: ScoringWeightsVersionRecord;
  versions: ScoringWeightsVersionRecord[];
  byCategory: LearningSegmentStatDto[];
  byAngle: LearningSegmentStatDto[];
  suggestions: WeightSuggestionRecord[];
}

export interface BackupFileInfo {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
  isSafetyBackup: boolean;
}

export interface BackupStatusDto {
  backupsDir: string;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  lastBackupSizeBytes: number | null;
  lastError: string | null;
  isDueForDailyBackup: boolean;
  backups: BackupFileInfo[];
}

export interface BackupValidationDto {
  valid: boolean;
  filePath: string;
  fileName: string;
  integrityOk: boolean;
  fkOk: boolean;
  migrationCount: number;
  businessCount: number;
  sizeBytes: number;
  error: string | null;
}

export interface RetentionCandidateItem {
  businessId: string;
  displayName: string;
  status: string;
  category: 'lost_12m' | 'not_qualified_12m';
  cutoffDateUsed: string;
  contactCount: number;
  artifactCount: number;
}

export interface RetentionPreviewResult {
  generatedAt: string;
  candidates: RetentionCandidateItem[];
  totalBusinesses: number;
  totalContacts: number;
  totalArtifacts: number;
}

export interface DeletionRequestRecord {
  id: string;
  businessId: string | null;
  scope: 'single_prospect' | 'retention_12m_sweep';
  reason: string;
  affectedRecords: {
    businessCount: number;
    contactsScrubbed: number;
    artifactsRemoved: number;
  };
  status: 'previewed' | 'completed' | 'cancelled';
  executedAt: string | null;
  createdAt: string;
}

export interface RetentionExecutionResult {
  requestId: string;
  scope: 'single_prospect' | 'retention_12m_sweep';
  scrubbedBusinesses: number;
  scrubbedContacts: number;
  artifactsRemoved: number;
  executedAt: string;
}

export interface AutoUpdatePolicyDto {
  autoCheckEnabled: boolean;
  autoDownloadEnabled: boolean;
  autoInstallEnabled: boolean;
  provider: null;
  installerFormat: 'nsis-x64';
  codeSigningConfigured: boolean;
  policyNote: string;
}

export interface HomeSummaryDto {
  totalBusinesses: number;
  newTodayCount: number;
  qualifiedCount: number;
  highPriorityCount: number;
  verifiedEmailCount: number;
  emailsSentCount: number;
  repliesReceivedCount: number;
  followUpsDueCount: number;
  pendingDraftsCount: number;
  pendingMergeReviewsCount: number;
  activeJobsCount: number;
  activeJobSummary: string | null;
  latestSearch: {
    campaignId: string;
    name: string;
    status: string;
    runState: string | null;
    targetCount: number;
    createdCount: number;
    updatedAt: string;
  } | null;
  onboarding: {
    hasProfile: boolean;
    hasGovernorEmail: boolean;
    activeServiceCount: number;
    hasGmailConnected: boolean;
  };
  generatedAt: string;
}


