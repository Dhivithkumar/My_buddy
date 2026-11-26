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

export const PlaybookRuleSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,64}$/, 'Rule code must be lowercase snake_case'),
    signalCode: z.string().trim().min(1),
    opportunityTitle: z.string().trim().min(1).max(180),
    problemSummary: z.string().trim().min(1).max(600),
    inferredByDefault: z.literal(true),
    confidenceHint: z.enum(['low', 'medium', 'high']),
    serviceCode: ServiceCodeSchema.nullable(),
    angle: z.string().trim().min(1).max(80),
  })
  .strict();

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

export const CampaignConfigSchema = z
  .object({
    locations: z.array(LocationTargetSchema).min(1, 'At least one location is required').max(20),
    categoryCodes: z
      .array(CategoryCodeSchema)
      .min(1, 'Select at least one category')
      .max(10),
    serviceCodes: z
      .array(ServiceCodeSchema)
      .min(1, 'Select at least one active service')
      .max(20),
    targetCount: z
      .number()
      .int()
      .min(1, 'Target count must be at least 1')
      .max(200, 'MVP target count is capped at 200 businesses'),
    websiteFilter: WebsiteFilterSchema,
    minScore: z.number().int().min(0).max(100),
    contactRequirement: ContactRequirementSchema,
  })
  .strict();

export type CampaignConfig = z.infer<typeof CampaignConfigSchema>;

export const CampaignRecordSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    config: CampaignConfigSchema,
    status: CampaignStatusSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type CampaignRecord = z.infer<typeof CampaignRecordSchema>;

export const CreateCampaignInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Campaign name is required').max(120),
    config: CampaignConfigSchema,
  })
  .strict();

export type CreateCampaignInput = z.input<typeof CreateCampaignInputSchema>;

export const UpdateCampaignInputSchema = z
  .object({
    id: z.string().trim().min(1, 'Campaign ID is required'),
    name: z.string().trim().min(1, 'Campaign name is required').max(120),
    config: CampaignConfigSchema,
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
  })
  .strict();

export type ProfileSettingsInput = z.input<typeof ProfileSettingsSchema>;
export type ProfileSettings = z.infer<typeof ProfileSettingsSchema>;
