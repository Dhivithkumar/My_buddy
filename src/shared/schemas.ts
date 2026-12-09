import { z } from 'zod';

// ============================================================================
// Phase 0 Schemas (Preserved)
// ============================================================================

export const JobStatusSchema = z.enum(['queued', 'running', 'completed', 'dead']);
export type JobStatusDto = z.infer<typeof JobStatusSchema>;

export const DummyJobPayloadSchema = z
  .object({
    label: z.string().trim().min(1, 'Job label is required').max(120, 'Job label too long'),
    delayMs: z.number().int().min(0).max(30_000).default(500),
    shouldFailOnce: z.boolean().default(false),
  })
  .strict();

export type DummyJobPayload = z.infer<typeof DummyJobPayloadSchema>;

export const EnqueueDummyJobInputSchema = DummyJobPayloadSchema;
export type EnqueueDummyJobInput = z.input<typeof EnqueueDummyJobInputSchema>;

export const ListJobsInputSchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(25),
  })
  .strict();

export type ListJobsInput = z.input<typeof ListJobsInputSchema>;

export const JobRecordSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    payloadJson: z.string(),
    status: JobStatusSchema,
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    availableAt: z.number().int(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.number().int().nullable(),
    lastError: z.string().nullable(),
    resultJson: z.string().nullable(),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
  })
  .strict();

export type JobRecord = z.infer<typeof JobRecordSchema>;

export const WorkerStateSchema = z.enum([
  'starting',
  'running',
  'paused_memory',
  'stopping',
  'stopped',
  'error',
]);
export type WorkerState = z.infer<typeof WorkerStateSchema>;

export const AppStatusSchema = z
  .object({
    appName: z.string(),
    appVersion: z.string(),
    startupMs: z.number().nonnegative(),
    platform: z.string(),
    workerState: WorkerStateSchema,
    workerPid: z.number().int().nullable(),
    memoryGuardPaused: z.boolean(),
    memoryGuardReason: z.string(),
    freeSystemMB: z.number().nonnegative(),
    totalSystemMB: z.number().positive(),
    mainRssMB: z.number().nonnegative(),
    workerRssMB: z.number().nonnegative(),
    dbPath: z.string(),
    appliedMigrations: z.array(z.string()),
  })
  .strict();

export type AppStatus = z.infer<typeof AppStatusSchema>;

export const MainToWorkerMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('init'),
      dbPath: z.string().min(1),
      dataDir: z.string().min(1).optional(),
      pollIntervalMs: z.number().int().min(100).max(10_000).default(500),
      leaseDurationMs: z.number().int().min(1000).max(120_000).default(15_000),
    })
    .strict(),
  z.object({ type: z.literal('wake') }).strict(),
  z.object({ type: z.literal('shutdown') }).strict(),
]);

export type MainToWorkerMessage = z.infer<typeof MainToWorkerMessageSchema>;

export const WorkerToMainMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('ready'),
      pid: z.number().int(),
    })
    .strict(),
  z
    .object({
      type: z.literal('telemetry'),
      workerState: WorkerStateSchema,
      memoryGuardPaused: z.boolean(),
      memoryGuardReason: z.string(),
      freeSystemMB: z.number().nonnegative(),
      totalSystemMB: z.number().positive(),
      workerRssMB: z.number().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('job-updated'),
      jobId: z.string(),
      status: JobStatusSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('discovery-progress'),
      campaignId: z.string(),
      runId: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal('research-progress'),
      campaignId: z.string().optional(),
      businessId: z.string().optional(),
      processed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      status: z.enum(['queued', 'running', 'completed', 'failed']),
      message: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('scoring-progress'),
      campaignId: z.string().optional(),
      businessId: z.string().optional(),
      stage: z.enum(['opportunity.match', 'scoring.run']),
      processed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      status: z.enum(['queued', 'running', 'completed', 'failed']),
      message: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('draft-progress'),
      campaignId: z.string().optional(),
      businessId: z.string().optional(),
      processed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      status: z.enum(['queued', 'running', 'completed', 'failed']),
      usedFallback: z.boolean().optional(),
      message: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('daily-progress'),
      dailyRunId: z.string(),
      status: z.enum([
        'queued',
        'running',
        'paused_resource',
        'awaiting_drafts',
        'completed',
        'partial',
        'failed',
      ]),
      freshDiscoveredCount: z.number().int().nonnegative(),
      freshQualifiedCount: z.number().int().nonnegative(),
      duplicatesSkippedCount: z.number().int().nonnegative(),
      marketsProcessedCount: z.number().int().nonnegative(),
      message: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('daily-ready-for-drafting'),
      dailyRunId: z.string(),
      eligibleBusinessIds: z.array(z.string()),
    })
    .strict(),
  z
    .object({
      type: z.literal('shutdown-ack'),
    })
    .strict(),
  z
    .object({
      type: z.literal('error'),
      message: z.string(),
    })
    .strict(),
]);

export type WorkerToMainMessage = z.infer<typeof WorkerToMainMessageSchema>;

// ============================================================================
// Phase 1 Schemas: Service Catalog, Categories, Playbooks, Campaigns, Templates, Settings
// ============================================================================

export const ServiceCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9_-]{1,63}$/,
    'Service code must be 2–64 lowercase letters, digits, hyphens, or underscores',
  );

export const PortfolioUrlSchema = z
  .string()
  .trim()
  .url('Portfolio entry must be a valid URL')
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Portfolio URL must use http:// or https://');

export const CreateServiceInputSchema = z
  .object({
    code: ServiceCodeSchema,
    name: z.string().trim().min(1, 'Service name is required').max(120, 'Service name too long'),
    description: z
      .string()
      .trim()
      .min(1, 'Service description is required')
      .max(2000, 'Service description too long'),
    priceFrom: z
      .number()
      .finite()
      .nonnegative('Starting price cannot be negative')
      .nullable()
      .optional(),
    portfolioUrls: z.array(PortfolioUrlSchema).max(20, 'Maximum 20 portfolio URLs').default([]),
    active: z.boolean().default(true),
  })
  .strict();

export type CreateServiceInput = z.input<typeof CreateServiceInputSchema>;
export type CreateServiceData = z.infer<typeof CreateServiceInputSchema>;

export const UpdateServiceInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Service ID is required'),
    code: ServiceCodeSchema,
    name: z.string().trim().min(1, 'Service name is required').max(120, 'Service name too long'),
    description: z
      .string()
      .trim()
      .min(1, 'Service description is required')
      .max(2000, 'Service description too long'),
    priceFrom: z
      .number()
      .finite()
      .nonnegative('Starting price cannot be negative')
      .nullable()
      .optional(),
    portfolioUrls: z.array(PortfolioUrlSchema).max(20, 'Maximum 20 portfolio URLs').default([]),
    active: z.boolean(),
  })
  .strict();

export type UpdateServiceInput = z.input<typeof UpdateServiceInputSchema>;
export type UpdateServiceData = z.infer<typeof UpdateServiceInputSchema>;

export const SetServiceActiveInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Service ID is required'),
    active: z.boolean(),
  })
  .strict();

export type SetServiceActiveInput = z.infer<typeof SetServiceActiveInputSchema>;

export const ServiceRecordSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    description: z.string(),
    priceFrom: z.number().nullable(),
    portfolioUrls: z.array(z.string()),
    active: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type ServiceRecord = z.infer<typeof ServiceRecordSchema>;

// Categories -----------------------------------------------------------------

export const CategoryCodeSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'Invalid category code');

export const CategoryDefinitionSchema = z
  .object({
    code: CategoryCodeSchema,
    name: z.string().trim().min(1, 'Category name cannot be empty').max(80),
    description: z.string().trim().min(1, 'Category description is required').max(400),
    active: z.boolean(),
    osmTags: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export type CategoryDefinition = z.infer<typeof CategoryDefinitionSchema>;

export const CategoryListSchema = z.array(CategoryDefinitionSchema).min(1);

export const CategoryLoadResultSchema = z
  .object({
    categories: z.array(CategoryDefinitionSchema),
    errors: z.array(z.string()),
  })
  .strict();

export type CategoryLoadResult = z.infer<typeof CategoryLoadResultSchema>;

// Playbooks ------------------------------------------------------------------

export const PlaybookSignalKindSchema = z.enum([
  'website_presence',
  'conversion_gap',
  'technical_hygiene',
  'trust_signal',
]);

export const PlaybookSignalSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,64}$/, 'Signal code must be lowercase snake_case'),
    label: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(500),
    kind: PlaybookSignalKindSchema,
  })
  .strict();

export const PlaybookFactConditionSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    op: z.enum(['equals', 'not_equals', 'gte', 'lte', 'exists']),
    value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    independentGroup: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const PlaybookRequiredFactSchema = z
  .object({
    factKey: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    independentGroup: z.string().trim().min(1).max(80),
  })
  .strict();

export const PlaybookMissingInfoSpecSchema = z
  .object({
    field: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    checkType: z.enum([
      'fact_missing',
      'website_unconfirmed',
      'contact_missing',
      'address_incomplete',
    ]),
  })
  .strict();

export const PlaybookMatchingConditionsSchema = z
  .object({
    websiteClasses: z
      .array(
        z.enum([
          'CONFIRMED_OFFICIAL_WEBSITE',
          'WEBSITE_FOUND_BUT_UNVERIFIED',
          'WEBSITE_INACCESSIBLE',
          'WEBSITE_POSSIBLY_OUTDATED',
          'NO_WEBSITE_FOUND',
          'INSUFFICIENT_EVIDENCE',
        ]),
      )
      .optional(),
    factConditions: z.array(PlaybookFactConditionSchema).optional(),
    allowCategoryOnlyInference: z.boolean().optional(),
  })
  .strict();

export const PlaybookRuleSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,64}$/, 'Rule code must be lowercase snake_case'),
    signalCode: z.string().trim().min(1),
    opportunityTitle: z.string().trim().min(1).max(180),
    problemSummary: z.string().trim().min(1).max(600),
    inferredByDefault: z.boolean().default(true),
    confidenceHint: z.enum(['low', 'medium', 'high']),
    serviceCode: ServiceCodeSchema.nullable(),
    angle: z.string().trim().min(1).max(80),
    matchingConditions: PlaybookMatchingConditionsSchema.optional(),
    requiredFacts: z.array(PlaybookRequiredFactSchema).optional(),
    optionalFacts: z.array(PlaybookRequiredFactSchema).optional(),
    missingInfoSpecs: z.array(PlaybookMissingInfoSpecSchema).optional(),
  })
  .strict();

export type PlaybookRule = z.infer<typeof PlaybookRuleSchema>;

export const OutreachAngleSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,64}$/, 'Angle code must be lowercase snake_case'),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500),
    openerGuidance: z.string().trim().min(1).max(500),
  })
  .strict();

export const PlaybookRulesSchema = z
  .object({
    categoryCode: CategoryCodeSchema,
    version: z.number().int().positive(),
    description: z.string().trim().min(1).max(600),
    signals: z.array(PlaybookSignalSchema).min(1),
    rules: z.array(PlaybookRuleSchema).min(1),
    associatedServiceCodes: z.array(ServiceCodeSchema).default([]),
    outreachAngles: z.array(OutreachAngleSchema).min(1),
  })
  .strict();

export type PlaybookRules = z.infer<typeof PlaybookRulesSchema>;

export const PlaybookRecordSchema = z
  .object({
    id: z.string(),
    categoryCode: z.string(),
    version: z.number().int().positive(),
    rules: PlaybookRulesSchema,
    validationErrors: z.array(z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type PlaybookRecord = z.infer<typeof PlaybookRecordSchema>;

export const PlaybookLoadErrorSchema = z
  .object({
    source: z.string(),
    message: z.string(),
  })
  .strict();

export type PlaybookLoadError = z.infer<typeof PlaybookLoadErrorSchema>;

export const PlaybookLoadResultSchema = z
  .object({
    playbooks: z.array(PlaybookRecordSchema),
    errors: z.array(PlaybookLoadErrorSchema),
  })
  .strict();

export type PlaybookLoadResult = z.infer<typeof PlaybookLoadResultSchema>;

export const ValidatePlaybookInputSchema = z
  .object({
    categoryCode: CategoryCodeSchema,
    rawJson: z.string().min(2, 'JSON content cannot be empty'),
  })
  .strict();

export type ValidatePlaybookInput = z.infer<typeof ValidatePlaybookInputSchema>;

export const PlaybookValidationResultSchema = z
  .object({
    valid: z.boolean(),
    errors: z.array(z.string()),
    parsed: PlaybookRulesSchema.nullable(),
  })
  .strict();

export type PlaybookValidationResult = z.infer<typeof PlaybookValidationResultSchema>;

export const UpdatePlaybookInputSchema = z
  .object({
    categoryCode: CategoryCodeSchema,
    rules: PlaybookRulesSchema,
  })
  .strict();

export type UpdatePlaybookInput = z.infer<typeof UpdatePlaybookInputSchema>;

export const CategoryCodeInputSchema = z
  .object({
    categoryCode: CategoryCodeSchema,
  })
  .strict();

// Campaigns & Templates ------------------------------------------------------

export const LocationTargetSchema = z
  .object({
    country: z.string().trim().min(1, 'Country is required').max(80),
    state: z.string().trim().max(80).default(''),
    city: z.string().trim().min(1, 'City is required').max(80),
  })
  .strict();

export type LocationTarget = z.infer<typeof LocationTargetSchema>;

export const WebsiteFilterSchema = z.enum([
  'no_website_found',
  'exists',
  'inaccessible',
  'possibly_outdated',
  'no_booking',
  'all',
]);
export type WebsiteFilter = z.infer<typeof WebsiteFilterSchema>;

export const ContactRequirementSchema = z.enum(['email', 'phone', 'any']);
export type ContactRequirement = z.infer<typeof ContactRequirementSchema>;

export const CampaignStatusSchema = z.enum(['draft', 'running', 'paused', 'done']);
export type CampaignStatus = z.infer<typeof CampaignStatusSchema>;

export const MVP_MAX_CAMPAIGN_LOCATIONS = 1;
export const MVP_MAX_CAMPAIGN_CATEGORIES = 3;
export const MVP_MAX_CAMPAIGN_TARGET_COUNT = 200;

export const CampaignConfigSchema = z
  .object({
    locations: z
      .array(LocationTargetSchema)
      .min(1, 'At least one location is required')
      .max(
        MVP_MAX_CAMPAIGN_LOCATIONS,
        'MVP campaigns support 1 city per run (use Market Rotation for multi-city queues)',
      ),
    categoryCodes: z
      .array(CategoryCodeSchema)
      .min(0)
      .max(MVP_MAX_CAMPAIGN_CATEGORIES, 'MVP campaigns support up to 3 categories per run'),
    businessName: z
      .string()
      .trim()
      .max(120, 'Business name is too long')
      .optional(),
    serviceCodes: z
      .array(ServiceCodeSchema)
      .min(1, 'Select at least one active service')
      .max(20),
    targetCount: z
      .number()
      .int()
      .min(1, 'Target count must be at least 1')
      .max(MVP_MAX_CAMPAIGN_TARGET_COUNT, 'MVP target count is capped at 200 businesses'),
    websiteFilter: WebsiteFilterSchema,
    minScore: z.number().int().min(0).max(100),
    contactRequirement: ContactRequirementSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasBusinessName = Boolean(data.businessName && data.businessName.trim().length > 0);
    if (!hasBusinessName && data.categoryCodes.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryCodes'],
        message: 'Select at least one category or enter a business name',
      });
    }
  });

export type CampaignConfig = z.infer<typeof CampaignConfigSchema>;

export const CampaignPipelineModeSchema = z.enum(['discovery_only', 'full_pipeline']);
export type CampaignPipelineMode = z.infer<typeof CampaignPipelineModeSchema>;

export const CampaignRecordSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    config: CampaignConfigSchema,
    status: CampaignStatusSchema,
    searchPrompt: z.string().nullable().optional(),
    goalQualifiedCount: z.number().int().positive().nullable().optional(),
    pipelineMode: CampaignPipelineModeSchema.optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type CampaignRecord = z.infer<typeof CampaignRecordSchema>;

export const CreateCampaignInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Campaign name is required').max(120),
    config: CampaignConfigSchema,
    searchPrompt: z.string().trim().max(500).nullable().optional(),
    goalQualifiedCount: z.number().int().min(1).max(200).nullable().optional(),
    pipelineMode: CampaignPipelineModeSchema.optional(),
  })
  .strict();

export type CreateCampaignInput = z.input<typeof CreateCampaignInputSchema>;

export const UpdateCampaignInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Campaign ID is required'),
    name: z.string().trim().min(1, 'Campaign name is required').max(120),
    config: CampaignConfigSchema,
    searchPrompt: z.string().trim().max(500).nullable().optional(),
    goalQualifiedCount: z.number().int().min(1).max(200).nullable().optional(),
    pipelineMode: CampaignPipelineModeSchema.optional(),
  })
  .strict();

export type UpdateCampaignInput = z.input<typeof UpdateCampaignInputSchema>;

export const DuplicateCampaignInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Campaign ID is required'),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type DuplicateCampaignInput = z.infer<typeof DuplicateCampaignInputSchema>;

export const IdInputSchema = z
  .object({
    id: z.string().trim().min(1, 'ID is required'),
  })
  .strict();

export const CampaignTemplateRecordSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    config: CampaignConfigSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type CampaignTemplateRecord = z.infer<typeof CampaignTemplateRecordSchema>;

export const CreateTemplateInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Template name is required').max(120),
    config: CampaignConfigSchema,
  })
  .strict();

export type CreateTemplateInput = z.input<typeof CreateTemplateInputSchema>;

export const UpdateTemplateInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Template ID is required'),
    name: z.string().trim().min(1, 'Template name is required').max(120),
  })
  .strict();

export type UpdateTemplateInput = z.infer<typeof UpdateTemplateInputSchema>;

export const DuplicateTemplateInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Template ID is required'),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type DuplicateTemplateInput = z.infer<typeof DuplicateTemplateInputSchema>;

export const CreateCampaignFromTemplateInputSchema = z
  .object({
    templateId: z.string().trim().min(1, 'Template ID is required'),
    campaignName: z.string().trim().min(1, 'Campaign name is required').max(120),
  })
  .strict();

export type CreateCampaignFromTemplateInput = z.infer<
  typeof CreateCampaignFromTemplateInputSchema
>;

// Profile Settings -----------------------------------------------------------

export const ProfileSettingsSchema = z
  .object({
    yourName: z.string().trim().min(1, 'Your name is required').max(120),
    businessName: z.string().trim().min(1, 'Business name is required').max(140),
    physicalAddress: z
      .string()
      .trim()
      .min(1, 'Physical business address is required for outreach footers')
      .max(400),
    phone: z
      .string()
      .trim()
      .max(30)
      .refine(
        (val) => val === '' || /^[+()0-9\s-]{7,24}$/.test(val),
        'Phone number format is invalid',
      )
      .default(''),
    email: z
      .string()
      .trim()
      .max(160)
      .refine((val) => val === '' || z.string().email().safeParse(val).success, 'Email format is invalid')
      .default(''),
    emailSignature: z.string().trim().max(2000, 'Email signature is too long').default(''),
    writingTone: z.enum(['consultative', 'direct', 'warm']).default('consultative'),
    defaultLanguage: z.string().trim().min(2).max(16).default('en'),
    writingStyleSamples: z
      .array(z.string().trim().min(5).max(500))
      .max(5, 'Maximum 5 writing style samples')
      .default([]),
  })
  .strict();

export type ProfileSettingsInput = z.input<typeof ProfileSettingsSchema>;
export type ProfileSettings = z.infer<typeof ProfileSettingsSchema>;

// ============================================================================
// Phase 2 Schemas: Discovery, Imports, Businesses, Entities, Extracts, Governor
// ============================================================================

export const CampaignIdInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
  })
  .strict();

export const CsvColumnMappingSchema = z
  .object({
    businessName: z.string().trim().min(1).optional(),
    category: z.string().trim().min(1).optional(),
    address: z.string().trim().min(1).optional(),
    city: z.string().trim().min(1).optional(),
    state: z.string().trim().min(1).optional(),
    country: z.string().trim().min(1).optional(),
    latitude: z.string().trim().min(1).optional(),
    longitude: z.string().trim().min(1).optional(),
    website: z.string().trim().min(1).optional(),
    phone: z.string().trim().min(1).optional(),
    email: z.string().trim().min(1).optional(),
    sourceUrl: z.string().trim().min(1).optional(),
    externalSourceId: z.string().trim().min(1).optional(),
    notes: z.string().trim().min(1).optional(),
  })
  .strict();

export const ValidateCsvMappingInputSchema = z
  .object({
    sessionId: z.string().trim().min(1, 'CSV import session ID is required'),
    mapping: CsvColumnMappingSchema,
    defaultCategoryCode: CategoryCodeSchema,
    defaultCountryCode: z
      .string()
      .trim()
      .max(2)
      .nullable()
      .optional(),
    attribution: z.string().trim().max(200).optional(),
  })
  .strict();

export type ValidateCsvMappingInput = z.input<typeof ValidateCsvMappingInputSchema>;

export const ConfirmCsvImportInputSchema = ValidateCsvMappingInputSchema.extend({
  campaignId: z.string().trim().min(1).nullable().optional(),
}).strict();

export type ConfirmCsvImportInput = z.input<typeof ConfirmCsvImportInputSchema>;

export const ManualBusinessInputSchema = z
  .object({
    displayName: z.string().trim().min(1, 'Business name is required').max(160),
    categoryCode: CategoryCodeSchema,
    address: z.string().trim().max(300).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    country: z.string().trim().max(100).optional(),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lon: z.number().finite().min(-180).max(180).nullable().optional(),
    website: z.string().trim().max(300).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(1000).optional(),
    campaignId: z.string().trim().min(1).nullable().optional(),
  })
  .strict()
  .refine(
    (val) => (val.lat === undefined || val.lat === null) === (val.lon === undefined || val.lon === null),
    'Both latitude and longitude must be provided together',
  );

export type ManualBusinessInput = z.input<typeof ManualBusinessInputSchema>;

export const ListBusinessesInputSchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    categoryCode: CategoryCodeSchema.optional(),
    sourceCode: z
      .enum(['overture', 'foursquare_os', 'osm_overpass', 'wikidata', 'csv_import', 'url_list', 'manual'])
      .optional(),
    campaignId: z.string().trim().min(1).optional(),
    includeMerged: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).default(100),
    offset: z.number().int().min(0).default(0),
  })
  .strict();

export type ListBusinessesInput = z.input<typeof ListBusinessesInputSchema>;

export const ListMergeCandidatesInputSchema = z
  .object({
    status: z.enum(['pending', 'merged', 'rejected']).default('pending'),
  })
  .strict();

export const ConfirmMergeInputSchema = z
  .object({
    mergeCandidateId: z.string().trim().min(1).optional(),
    winnerBusinessId: z.string().trim().min(1, 'Target business ID is required'),
    loserBusinessId: z.string().trim().min(1, 'Candidate business ID is required'),
  })
  .strict();

export type ConfirmMergeInput = z.infer<typeof ConfirmMergeInputSchema>;

export const RejectMergeCandidateInputSchema = z
  .object({
    mergeCandidateId: z.string().trim().min(1, 'Merge candidate ID is required'),
  })
  .strict();

export const ReverseMergeInputSchema = z
  .object({
    loserBusinessId: z.string().trim().min(1, 'Merged business ID is required'),
  })
  .strict();

export const AreaResolveInputSchema = z
  .object({
    country: z.string().trim().min(1, 'Country is required').max(80),
    state: z.string().trim().max(80).default(''),
    city: z.string().trim().min(1, 'City is required').max(80),
  })
  .strict();

export type AreaResolveInput = z.input<typeof AreaResolveInputSchema>;

export const SaveManualAreaInputSchema = z
  .object({
    country: z.string().trim().min(1).max(80),
    state: z.string().trim().max(80).default(''),
    city: z.string().trim().min(1).max(80),
    displayName: z.string().trim().min(1).max(160),
    minLon: z.number().finite().min(-180).max(180),
    minLat: z.number().finite().min(-90).max(90),
    maxLon: z.number().finite().min(-180).max(180),
    maxLat: z.number().finite().min(-90).max(90),
  })
  .strict();

export type SaveManualAreaInput = z.input<typeof SaveManualAreaInputSchema>;

export const RegisterLocalExtractInputSchema = z
  .object({
    sourceCode: z.enum(['overture', 'foursquare_os']),
    releaseVersion: z.string().trim().min(1, 'Release version is required').max(80),
    regionKey: z.string().trim().min(1, 'Region key is required').max(80),
    licenceMetadata: z.string().trim().min(1, 'Licence metadata is required').max(200),
  })
  .strict();

export type RegisterLocalExtractInput = z.infer<typeof RegisterLocalExtractInputSchema>;

export const RefreshRemoteExtractInputSchema = RegisterLocalExtractInputSchema.extend({
  sourceParquetUrl: z.string().trim().min(1, 'Parquet source URL is required').max(500),
  bbox: z
    .object({
      minLon: z.number().finite().min(-180).max(180),
      minLat: z.number().finite().min(-90).max(90),
      maxLon: z.number().finite().min(-180).max(180),
      maxLat: z.number().finite().min(-90).max(90),
    })
    .strict()
    .optional(),
}).strict();

export type RefreshRemoteExtractInput = z.infer<typeof RefreshRemoteExtractInputSchema>;

export const GovernorSettingsInputSchema = z
  .object({
    nominatimContactEmail: z
      .string()
      .trim()
      .max(160)
      .refine((v) => v === '' || z.string().email().safeParse(v).success, 'Invalid contact email')
      .default(''),
    nominatimMinIntervalMs: z.number().int().min(1000).max(10_000).default(1000),
    overpassMinIntervalMs: z.number().int().min(5000).max(60_000).default(5000),
    overpassEndpoint: z
      .string()
      .trim()
      .url()
      .default('https://overpass-api.de/api/interpreter'),
    overpassFallbackEndpoint: z
      .string()
      .trim()
      .refine((v) => v === '' || z.string().url().safeParse(v).success, 'Invalid fallback URL')
      .default(''),
    requestTimeoutMs: z.number().int().min(5000).max(120_000).default(60_000),
  })
  .strict();

export type GovernorSettingsDto = z.infer<typeof GovernorSettingsInputSchema>;
export type GovernorSettingsDtoInput = z.input<typeof GovernorSettingsInputSchema>;

// ---------------------------------------------------------------------------
// Phase 3: Website Intelligence + Contact Discovery + Evidence Schemas
// ---------------------------------------------------------------------------

const httpUrlSchema = z
  .string()
  .trim()
  .min(4, 'Website URL is required')
  .max(500)
  .refine((raw) => {
    try {
      const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
      const u = new URL(candidate);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Enter a valid http:// or https:// website URL');

export const StartCampaignResearchInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
    recheckStaleOnly: z.boolean().default(false),
    enableCandidateProbe: z.boolean().default(false),
    enableCtLookup: z.boolean().default(false),
    limit: z.number().int().min(1).max(2000).default(250),
  })
  .strict();

export type StartCampaignResearchInput = z.input<typeof StartCampaignResearchInputSchema>;

export const ResearchBusinessInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    manualCandidateUrl: httpUrlSchema.optional(),
    enableCandidateProbe: z.boolean().default(false),
    enableCtLookup: z.boolean().default(false),
  })
  .strict();

export type ResearchBusinessInput = z.input<typeof ResearchBusinessInputSchema>;

export const AddManualNoteInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    url: httpUrlSchema.optional(),
    noteText: z.string().trim().min(2, 'Observation note cannot be empty').max(2000),
  })
  .strict();

export type AddManualNoteInput = z.infer<typeof AddManualNoteInputSchema>;

export const FactDecisionInputSchema = z
  .object({
    factId: z.string().trim().min(1, 'Fact ID is required'),
    decision: z.enum(['verify', 'reject']),
  })
  .strict();

export type FactDecisionInput = z.infer<typeof FactDecisionInputSchema>;

export const WebsiteManualOverrideInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    mode: z.enum(['official_url', 'no_website']),
    url: httpUrlSchema.optional(),
  })
  .strict()
  .refine(
    (data) => data.mode !== 'official_url' || Boolean(data.url),
    'Official website URL is required when setting a manual website',
  );

export type WebsiteManualOverrideInput = z.infer<typeof WebsiteManualOverrideInputSchema>;

export const ContactDecisionInputSchema = z
  .object({
    contactId: z.string().trim().min(1, 'Contact ID is required'),
    decision: z.enum(['confirm', 'invalidate', 'set_primary']),
  })
  .strict();

export type ContactDecisionInput = z.infer<typeof ContactDecisionInputSchema>;

export const ListResearchSummariesInputSchema = z
  .object({
    businessIds: z.array(z.string().trim().min(1)).max(500),
  })
  .strict();

export type ListResearchSummariesInput = z.infer<typeof ListResearchSummariesInputSchema>;

// ---------------------------------------------------------------------------
// Phase 4: Opportunities Engine & Deterministic Lead Scoring Schemas
// ---------------------------------------------------------------------------

export const RunCampaignIntelInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
    limit: z.number().int().min(1).max(2000).default(500),
  })
  .strict();

export type RunCampaignIntelInput = z.input<typeof RunCampaignIntelInputSchema>;

export const RunBusinessIntelInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    campaignId: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export type RunBusinessIntelInput = z.input<typeof RunBusinessIntelInputSchema>;

export const GetBusinessIntelBundleInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    campaignId: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export type GetBusinessIntelBundleInput = z.input<typeof GetBusinessIntelBundleInputSchema>;

export const LeadsQuickFilterSchema = z.enum([
  'best_opportunities',
  'no_website',
  'no_website_with_email',
  'outdated_website',
  'website_problems',
  'verified_email',
  'phone_or_whatsapp',
  'high_score',
  'not_contacted',
  'contacted',
  'replied',
  'followup_due',
]);

export type LeadsQuickFilter = z.infer<typeof LeadsQuickFilterSchema>;

export const OpenExternalWaMeInputSchema = z
  .object({
    url: z.string().trim().min(12).max(4000),
  })
  .strict();

export type OpenExternalWaMeInput = z.infer<typeof OpenExternalWaMeInputSchema>;

export const QuickAddPresetServicesInputSchema = z
  .object({
    presetCodes: z
      .array(z.string().trim().min(2).max(50))
      .min(1, 'Select at least one service preset')
      .max(12),
  })
  .strict();

export type QuickAddPresetServicesInput = z.infer<typeof QuickAddPresetServicesInputSchema>;

export const ListProspectsInputSchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    campaignId: z.string().trim().max(80).optional(),
    categoryCode: z.string().trim().max(80).optional(),
    websiteClassification: z
      .enum([
        'CONFIRMED_OFFICIAL_WEBSITE',
        'WEBSITE_FOUND_BUT_UNVERIFIED',
        'WEBSITE_INACCESSIBLE',
        'WEBSITE_POSSIBLY_OUTDATED',
        'NO_WEBSITE_FOUND',
        'INSUFFICIENT_EVIDENCE',
      ])
      .optional(),
    contactQuality: z
      .enum(['sendable_email', 'has_email', 'phone_only', 'social_only', 'none'])
      .optional(),
    quickFilter: LeadsQuickFilterSchema.optional(),
    opportunityOrService: z.string().trim().max(100).optional(),
    minScore: z.number().min(0).max(100).optional(),
    maxScore: z.number().min(0).max(100).optional(),
    crmStage: z
      .enum(['Discovered', 'Qualified', 'Drafted', 'Sent', 'Replied', 'Meeting', 'Won', 'Lost'])
      .optional(),
    sortBy: z
      .enum(['score_desc', 'score_asc', 'opportunity', 'name_asc'])
      .default('score_desc'),
    includeMerged: z.boolean().default(false),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict();

export type ListProspectsInput = z.input<typeof ListProspectsInputSchema>;

// ---------------------------------------------------------------------------
// Phase 5: AI Outreach Drafts, Claim Approval, Suppression & Gmail Schemas
// ---------------------------------------------------------------------------

export const AiSettingsUpdateInputSchema = z
  .object({
    provider: z.enum(['gemini', 'groq', 'ollama', 'template_only']).default('gemini'),
    model: z.string().trim().min(1).max(80).default('gemini-2.5-flash-lite'),
    apiKey: z.string().trim().max(300).optional(),
    clearApiKey: z.boolean().default(false),
  })
  .strict();

export type AiSettingsUpdateInput = z.input<typeof AiSettingsUpdateInputSchema>;

export const GroqSettingsUpdateInputSchema = z
  .object({
    enabled: z.boolean().default(false),
    model: z.string().trim().min(1).max(120).default('llama-3.3-70b-versatile'),
    apiKey: z.string().trim().max(300).optional(),
    clearApiKey: z.boolean().default(false),
  })
  .strict();

export type GroqSettingsUpdateInput = z.input<typeof GroqSettingsUpdateInputSchema>;

export const OutreachLimitsUpdateInputSchema = z
  .object({
    dailySendCap: z
      .number()
      .int()
      .min(1)
      .max(20, 'Maximum automatic daily send cap is 20 emails/day in Phase 6b')
      .default(20),
    minSendIntervalSeconds: z.number().int().min(120).max(3600).default(120),
    allowedCountries: z
      .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use 2-letter ISO country codes'))
      .min(1, 'At least one allowed country code is required')
      .max(20)
      .default(['IN']),
  })
  .strict();

export type OutreachLimitsUpdateInput = z.input<typeof OutreachLimitsUpdateInputSchema>;

export const GmailConfigConnectInputSchema = z
  .object({
    clientId: z.string().trim().min(10, 'Google OAuth Desktop Client ID is required').max(250),
    clientSecret: z.string().trim().max(250).optional(),
  })
  .strict();

export type GmailConfigConnectInput = z.infer<typeof GmailConfigConnectInputSchema>;

export const GenerateBusinessDraftInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    opportunityId: z.string().trim().min(1).optional(),
    contactPointId: z.string().trim().min(1).optional(),
    tone: z.enum(['consultative', 'direct', 'warm']).optional(),
    language: z.string().trim().min(2).max(16).optional(),
  })
  .strict();

export type GenerateBusinessDraftInput = z.input<typeof GenerateBusinessDraftInputSchema>;

export const GenerateBatchDraftsInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
    limit: z.number().int().min(1).max(50).default(10),
    tone: z.enum(['consultative', 'direct', 'warm']).optional(),
    language: z.string().trim().min(2).max(16).optional(),
  })
  .strict();

export type GenerateBatchDraftsInput = z.input<typeof GenerateBatchDraftsInputSchema>;

export const UpdateDraftContentInputSchema = z
  .object({
    draftId: z.string().trim().min(1, 'Draft ID is required'),
    subject: z.string().trim().min(1, 'Subject cannot be empty').max(240),
    body: z.string().trim().min(10, 'Email body is too short').max(15_000),
    contactPointId: z.string().trim().min(1).optional(),
  })
  .strict();

export type UpdateDraftContentInput = z.infer<typeof UpdateDraftContentInputSchema>;

export const SetClaimDecisionInputSchema = z
  .object({
    claimId: z.string().trim().min(1, 'Claim ID is required'),
    action: z.enum(['approve', 'unapprove', 'remove']),
  })
  .strict();

export type SetClaimDecisionInput = z.infer<typeof SetClaimDecisionInputSchema>;

export const RequestSendConfirmationInputSchema = z
  .object({
    draftId: z.string().trim().min(1, 'Draft ID is required'),
  })
  .strict();

export type RequestSendConfirmationInput = z.infer<typeof RequestSendConfirmationInputSchema>;

export const ConfirmSendDraftInputSchema = z
  .object({
    draftId: z.string().trim().min(1, 'Draft ID is required'),
    confirmToken: z.string().trim().min(16, 'Confirmation token is required').max(200),
    acknowledgeRecentContact: z.boolean().optional().default(false),
  })
  .strict();

export type ConfirmSendDraftInput = z.infer<typeof ConfirmSendDraftInputSchema>;

export const AddSuppressionInputSchema = z
  .object({
    value: z.string().trim().min(2, 'Suppression email, domain, or phone is required').max(200),
    entityType: z.enum(['email', 'domain', 'phone']),
    reason: z.enum(['opt_out', 'bounce', 'manual', 'complaint']),
    sourceRef: z.string().trim().max(200).optional(),
  })
  .strict();

export type AddSuppressionInput = z.infer<typeof AddSuppressionInputSchema>;

export const RemoveSuppressionInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Suppression ID is required'),
  })
  .strict();

export const ListOutboxInputSchema = z
  .object({
    tab: z
      .enum(['awaiting_approval', 'approved', 'scheduled', 'sent', 'failed', 'suppressed', 'all'])
      .default('awaiting_approval'),
  })
  .strict();

export type ListOutboxInput = z.input<typeof ListOutboxInputSchema>;

// ---------------------------------------------------------------------------
// Phase 6: CRM Stage Machine, Activity Notes, Reminders, Insights & Export
// ---------------------------------------------------------------------------

export const SharedCrmStageSchema = z.enum([
  'Discovered',
  'Qualified',
  'Drafted',
  'Sent',
  'Replied',
  'Meeting',
  'Won',
  'Lost',
]);

export const CrmGetTimelineInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict();

export type CrmGetTimelineInput = z.input<typeof CrmGetTimelineInputSchema>;

export const CrmTransitionStageInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    toStage: SharedCrmStageSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export type CrmTransitionStageInput = z.infer<typeof CrmTransitionStageInputSchema>;

export const CrmAddNoteInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    body: z.string().trim().min(1, 'Note cannot be empty').max(4000),
  })
  .strict();

export type CrmAddNoteInput = z.infer<typeof CrmAddNoteInputSchema>;

export const CrmCreateReminderInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    dueAtIso: z
      .string()
      .trim()
      .min(10, 'Due date and time is required')
      .refine((v) => Number.isFinite(Date.parse(v)), 'Invalid reminder due date/time'),
    note: z.string().trim().max(500).optional(),
    clientRequestId: z.string().trim().max(120).optional(),
  })
  .strict();

export type CrmCreateReminderInput = z.infer<typeof CrmCreateReminderInputSchema>;

export const CrmCompleteReminderInputSchema = z
  .object({
    reminderId: z.string().trim().min(1, 'Reminder ID is required'),
  })
  .strict();

export type CrmCompleteReminderInput = z.infer<typeof CrmCompleteReminderInputSchema>;

export const CrmRescheduleReminderInputSchema = z
  .object({
    reminderId: z.string().trim().min(1, 'Reminder ID is required'),
    dueAtIso: z
      .string()
      .trim()
      .min(10, 'New due date and time is required')
      .refine((v) => Number.isFinite(Date.parse(v)), 'Invalid new reminder due date/time'),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export type CrmRescheduleReminderInput = z.infer<typeof CrmRescheduleReminderInputSchema>;

export const CrmCancelReminderInputSchema = z
  .object({
    reminderId: z.string().trim().min(1, 'Reminder ID is required'),
  })
  .strict();

export type CrmCancelReminderInput = z.infer<typeof CrmCancelReminderInputSchema>;

export const InsightsDashboardInputSchema = z
  .object({
    campaignId: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export type InsightsDashboardInput = z.input<typeof InsightsDashboardInputSchema>;

export const ExportProspectsInputSchema = z
  .object({
    format: z.enum(['csv', 'xlsx']),
    mode: z.enum(['filtered', 'selected']),
    filters: ListProspectsInputSchema.partial().optional(),
    selectedBusinessIds: z.array(z.string().trim().min(1)).max(5000).optional(),
  })
  .strict();

export type ExportProspectsInput = z.input<typeof ExportProspectsInputSchema>;

// ---------------------------------------------------------------------------
// Phase 6b: Daily Lead Drop, Market Rotation, Compliance & Scheduled Send
// ---------------------------------------------------------------------------

export const CountryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Use a 2-letter ISO country code');

export const DailyLeadDropConfigUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    dailyQualifiedTarget: z.number().int().min(5).max(50).optional(),
    dailyDraftTarget: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export type DailyLeadDropConfigUpdateInput = z.infer<typeof DailyLeadDropConfigUpdateSchema>;

export const MarketCellCreateInputSchema = z
  .object({
    countryCode: CountryCodeSchema,
    city: z.string().trim().min(1, 'City is required').max(80),
    state: z.string().trim().max(80).optional(),
    categoryCode: CategoryCodeSchema,
    enabled: z.boolean().optional().default(true),
  })
  .strict();

export type MarketCellCreateInput = z.input<typeof MarketCellCreateInputSchema>;

export const MarketCellToggleInputSchema = z
  .object({
    cellId: z.string().trim().min(1, 'Market cell ID is required'),
    enabled: z.boolean(),
  })
  .strict();

export type MarketCellToggleInput = z.infer<typeof MarketCellToggleInputSchema>;

export const MarketCellDeleteInputSchema = z
  .object({
    cellId: z.string().trim().min(1, 'Market cell ID is required'),
  })
  .strict();

export const MarketCellReorderInputSchema = z
  .object({
    orderedIds: z.array(z.string().trim().min(1)).min(1).max(200),
  })
  .strict();

export type MarketCellReorderInput = z.infer<typeof MarketCellReorderInputSchema>;

export const DailyRunTriggerInputSchema = z
  .object({
    allowRetryFailedOrPartial: z.boolean().optional().default(true),
  })
  .strict();

export const CountryCompliancePolicyUpdateSchema = z
  .object({
    allowDefault: z.array(CountryCodeSchema).max(60),
    manualApproval: z.array(CountryCodeSchema).max(60),
    excluded: z.array(CountryCodeSchema).max(80),
    acknowledgeLegalDisclaimer: z.literal(true, {
      error: 'Acknowledge that default policies require your own legal verification',
    }),
  })
  .strict();

export type CountryCompliancePolicyUpdateInput = z.infer<
  typeof CountryCompliancePolicyUpdateSchema
>;

export const AuthorizeScheduledSendInputSchema = z
  .object({
    draftId: z.string().trim().min(1, 'Draft ID is required'),
    confirmToken: z.string().trim().min(16, 'Confirmation token is required').max(200),
    acknowledgeRecentContact: z.boolean().optional().default(false),
  })
  .strict();

export type AuthorizeScheduledSendInput = z.infer<typeof AuthorizeScheduledSendInputSchema>;

export const ScheduledSendCancelInputSchema = z
  .object({
    scheduledSendId: z.string().trim().min(1, 'Scheduled send ID is required'),
  })
  .strict();

export const ListScheduledSendsInputSchema = z
  .object({
    status: z
      .enum([
        'queued',
        'blocked_manual_review',
        'invalidated',
        'sending',
        'sent',
        'cancelled',
        'failed',
      ])
      .optional(),
  })
  .strict();

export const GrantCountryLeadExceptionInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    verificationNote: z.string().trim().min(3, 'Verification reason is required').max(400),
  })
  .strict();

export type GrantCountryLeadExceptionInput = z.infer<
  typeof GrantCountryLeadExceptionInputSchema
>;

export const RevokeCountryLeadExceptionInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

export const SetBusinessLegalVerificationInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    legalKind: z.enum(['company', 'sole_trader', 'unknown']),
    verifiedByHuman: z.boolean(),
    verificationNote: z.string().trim().max(400).default(''),
  })
  .strict();

export type SetBusinessLegalVerificationInput = z.infer<
  typeof SetBusinessLegalVerificationInputSchema
>;

// ---------------------------------------------------------------------------
// Phase 7: Evidence Depth Schemas
// ---------------------------------------------------------------------------

export const RunPsiForBusinessInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    force: z.boolean().optional().default(false),
  })
  .strict();

export type RunPsiForBusinessInput = z.input<typeof RunPsiForBusinessInputSchema>;

export const RunJsRenderForBusinessInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    captureScreenshot: z.boolean().optional().default(true),
  })
  .strict();

export type RunJsRenderForBusinessInput = z.input<typeof RunJsRenderForBusinessInputSchema>;

export const DeleteScreenshotArtifactInputSchema = z
  .object({
    evidenceId: z.string().trim().min(1, 'Screenshot evidence ID is required'),
  })
  .strict();

export type DeleteScreenshotArtifactInput = z.infer<typeof DeleteScreenshotArtifactInputSchema>;

export const ReadArtifactDataUrlInputSchema = z
  .object({
    kind: z.enum(['screenshot', 'mockup']),
    id: z.string().trim().min(1, 'Artifact ID is required'),
  })
  .strict();

export type ReadArtifactDataUrlInput = z.infer<typeof ReadArtifactDataUrlInputSchema>;

export const GenerateMultichannelDraftInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    channel: z.enum(['whatsapp', 'call']),
    followUpLine: z.string().trim().max(240).optional(),
  })
  .strict();

export type GenerateMultichannelDraftInput = z.infer<typeof GenerateMultichannelDraftInputSchema>;

export const UpdateLocalMultichannelDraftInputSchema = z
  .object({
    draftId: z.string().trim().min(1, 'Draft ID is required'),
    body: z.string().trim().min(1, 'Draft body cannot be empty').max(4000),
  })
  .strict();

export type UpdateLocalMultichannelDraftInput = z.infer<
  typeof UpdateLocalMultichannelDraftInputSchema
>;

export const ExportMiniAuditPdfInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
  })
  .strict();

export type ExportMiniAuditPdfInput = z.infer<typeof ExportMiniAuditPdfInputSchema>;

export const GeneratePreviewMockupInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
  })
  .strict();

export type GeneratePreviewMockupInput = z.infer<typeof GeneratePreviewMockupInputSchema>;

export const MarkMockupReviewedInputSchema = z
  .object({
    mockupId: z.string().trim().min(1, 'Mockup ID is required'),
  })
  .strict();

export type MarkMockupReviewedInput = z.infer<typeof MarkMockupReviewedInputSchema>;

export const OllamaSettingsUpdateInputSchema = z
  .object({
    enabled: z.boolean(),
    endpoint: z.string().trim().min(1).max(200).default('http://127.0.0.1:11434'),
    model: z.string().trim().min(1).max(120).default('qwen3:1.7b'),
  })
  .strict();

export type OllamaSettingsUpdateInput = z.input<typeof OllamaSettingsUpdateInputSchema>;

export const PsiSettingsUpdateInputSchema = z
  .object({
    apiKey: z.string().trim().max(300).optional(),
    clearApiKey: z.boolean().optional().default(false),
    autoRunOnOfficialSite: z.boolean().default(false),
  })
  .strict();

export type PsiSettingsUpdateInput = z.input<typeof PsiSettingsUpdateInputSchema>;

// ---------------------------------------------------------------------------
// Phase 8: Learning + Hardening Schemas
// ---------------------------------------------------------------------------

export const ManualReplyOutcomeSchema = z.enum([
  'interested',
  'not_interested',
  'meeting_requested',
  'asked_more_info',
  'not_now',
  'unsubscribe',
  'other',
]);

export const RecordManualReplyInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    outboundMessageId: z.string().trim().min(1, 'Sent email reference is required'),
    outcome: ManualReplyOutcomeSchema,
    replyDate: z.string().trim().min(8, 'Valid reply date is required'),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export type RecordManualReplyInput = z.infer<typeof RecordManualReplyInputSchema>;

export const CorrectManualReplyInputSchema = z
  .object({
    replyId: z.string().trim().min(1, 'Reply ID is required'),
    outcome: ManualReplyOutcomeSchema,
    replyDate: z.string().trim().min(8, 'Valid reply date is required'),
    notes: z.string().trim().max(2000).optional(),
    correctionReason: z.string().trim().min(3, 'Correction reason is required').max(400),
  })
  .strict();

export type CorrectManualReplyInput = z.infer<typeof CorrectManualReplyInputSchema>;

export const LearningCampaignFilterInputSchema = z
  .object({
    campaignId: z.string().trim().min(1).optional(),
  })
  .strict();

export type LearningCampaignFilterInput = z.infer<typeof LearningCampaignFilterInputSchema>;

export const DecideWeightSuggestionInputSchema = z
  .object({
    suggestionId: z.string().trim().min(1, 'Suggestion ID is required'),
    decision: z.enum(['accept', 'reject']),
  })
  .strict();

export type DecideWeightSuggestionInput = z.infer<typeof DecideWeightSuggestionInputSchema>;

export const ConfirmRestoreBackupInputSchema = z
  .object({
    backupRef: z.string().trim().min(1, 'Backup selection reference is required'),
    confirmationText: z.literal('RESTORE', {
      error: 'Type RESTORE exactly to confirm database replacement',
    }),
  })
  .strict();

export type ConfirmRestoreBackupInput = z.infer<typeof ConfirmRestoreBackupInputSchema>;

export const ExecuteRetentionSweepInputSchema = z
  .object({
    businessIds: z.array(z.string().trim().min(1)).max(2000).optional(),
    reason: z.string().trim().min(3, 'Retention sweep reason is required').max(400),
    confirmSweep: z.literal(true, {
      error: 'Explicit confirmation is required before deleting retention data',
    }),
  })
  .strict();

export type ExecuteRetentionSweepInput = z.infer<typeof ExecuteRetentionSweepInputSchema>;

export const ExecuteSingleDeletionInputSchema = z
  .object({
    businessId: z.string().trim().min(1, 'Business ID is required'),
    reason: z.string().trim().min(3, 'Deletion reason is required').max(400),
    confirmDelete: z.literal(true, {
      error: 'Explicit confirmation is required before deleting personal contact data',
    }),
  })
  .strict();

export type ExecuteSingleDeletionInput = z.infer<typeof ExecuteSingleDeletionInputSchema>;

// ---------------------------------------------------------------------------
// Milestone 2 Schemas: Custom Categories, NL Search, Source Health, URL Intake, Presets
// ---------------------------------------------------------------------------

export const ExtendedCategoryRecordSchema = CategoryDefinitionSchema.extend({
  source: z.enum(['built_in', 'custom']),
  overtureTerms: z.array(z.string()),
  fsqTerms: z.array(z.string()),
  wikidataTerms: z.array(z.string()),
}).strict();

export type ExtendedCategoryDto = z.infer<typeof ExtendedCategoryRecordSchema>;

export const CreateCustomCategoryInputSchema = z
  .object({
    name: z.string().trim().min(2, 'Category name is required').max(80),
    osmTags: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    overtureTerms: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    fsqTerms: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    wikidataTerms: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  })
  .strict();

export type CreateCustomCategoryInput = z.infer<typeof CreateCustomCategoryInputSchema>;

export const FindOrCreateNicheInputSchema = z
  .object({
    phrase: z.string().trim().min(2, 'Enter an industry or business type').max(120),
  })
  .strict();

export type FindOrCreateNicheInput = z.infer<typeof FindOrCreateNicheInputSchema>;

export const ParseNlSearchInputSchema = z
  .object({
    prompt: z.string().trim().min(2, 'Enter what clients you are looking for').max(500),
  })
  .strict();

export type ParseNlSearchInput = z.infer<typeof ParseNlSearchInputSchema>;

export const SetSourceEnabledInputSchema = z
  .object({
    sourceCode: z.enum(['osm_overpass', 'overture', 'foursquare_os', 'wikidata', 'csv_import', 'url_list']),
    enabled: z.boolean(),
  })
  .strict();

export type SetSourceEnabledInput = z.infer<typeof SetSourceEnabledInputSchema>;

export const DirectUrlIntakeInputSchema = z
  .object({
    rawText: z.string().trim().min(3, 'Paste at least one website URL or business line').max(50_000),
    categoryCode: CategoryCodeSchema,
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    country: z.string().trim().max(100).optional(),
    campaignId: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export type DirectUrlIntakeInput = z.infer<typeof DirectUrlIntakeInputSchema>;

export const SaveSearchPresetInputSchema = z
  .object({
    name: z.string().trim().min(2, 'Preset name is required').max(120),
    promptText: z.string().trim().min(1).max(500),
    config: CampaignConfigSchema,
  })
  .strict();

export type SaveSearchPresetInput = z.input<typeof SaveSearchPresetInputSchema>;

export interface SearchPresetRecord {
  id: string;
  name: string;
  promptText: string;
  config: CampaignConfig;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Milestone 4 Schemas: Mode 3 Auto-Send, Follow-Up Sequences & Global Kill Switch
// ---------------------------------------------------------------------------

export const SetGlobalSendingPausedInputSchema = z
  .object({
    paused: z.boolean(),
  })
  .strict();

export type SetGlobalSendingPausedInput = z.infer<typeof SetGlobalSendingPausedInputSchema>;

export const SetGmailReadonlyOptInInputSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

export type SetGmailReadonlyOptInInput = z.infer<typeof SetGmailReadonlyOptInInputSchema>;

export const AuthorizeAutoSendInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
    enabled: z.boolean(),
    testBatchReviewedCount: z.number().int().min(0).max(50).default(0),
    testBatchApproved: z.boolean().default(false),
    confirmAuthorize: z.literal(true).optional(),
  })
  .strict();

export type AuthorizeAutoSendInput = z.input<typeof AuthorizeAutoSendInputSchema>;

export const FollowUpStepInputSchema = z
  .object({
    stepNumber: z.number().int().min(1).max(3),
    delayDays: z.number().int().min(1).max(30),
    subjectTemplate: z.string().trim().min(2).max(160),
    bodyTemplate: z.string().trim().min(10).max(2000),
  })
  .strict();

export const SaveFollowUpSequenceInputSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'Campaign ID is required'),
    name: z.string().trim().min(2).max(120),
    steps: z.array(FollowUpStepInputSchema).min(1).max(3),
    active: z.boolean(),
  })
  .strict();

export type SaveFollowUpSequenceInput = z.infer<typeof SaveFollowUpSequenceInputSchema>;




