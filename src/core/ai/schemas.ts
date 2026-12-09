import { z } from 'zod';

export const PROMPT_VERSION = 'phase5-slots-v1' as const;
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite' as const;
export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile' as const;
export const SUPPORTED_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b',
] as const;

export const FactCardFactSchema = z.object({
  fact_id: z.string().min(1),
  key: z.string().min(1),
  value: z.string().min(1),
  status: z.enum(['verified', 'observed']),
  source_rank: z.number().int().min(1),
  evidence_ids: z.array(z.string().min(1)).min(1),
  observed_at: z.string().min(1),
  review_badge: z.enum(['[Human Verified]', '[Observed — Review Needed]']),
});

export type FactCardFact = z.infer<typeof FactCardFactSchema>;

export const FactCardExcludedItemSchema = z.object({
  fact_id: z.string().min(1),
  key: z.string().min(1),
  reason: z.enum(['superseded', 'rejected', 'conflict', 'stale_over_30d', 'missing_evidence', 'over_cap']),
});

export type FactCardExcludedItem = z.infer<typeof FactCardExcludedItemSchema>;

export const FactCardSchema = z.object({
  prospect_id: z.string().min(1),
  business_name: z.string().min(1),
  category: z.string().min(1),
  city: z.string().nullable(),
  country_code: z.string().nullable(),
  website_status: z.string().min(1),
  opportunity_id: z.string().nullable(),
  opportunity_code: z.string().nullable(),
  opportunity_title: z.string().nullable(),
  opportunity_angle: z.string().nullable(),
  service_id: z.string().nullable(),
  service_code: z.string().nullable(),
  service_name: z.string().nullable(),
  facts: z.array(FactCardFactSchema).max(4),
  excluded_facts: z.array(FactCardExcludedItemSchema),
  tone: z.enum(['consultative', 'direct', 'warm']),
  language: z.string().min(2).max(10),
});

export type FactCard = z.infer<typeof FactCardSchema>;

export const DraftClaimRefSchema = z.object({
  slot: z.enum(['opener', 'bridge']),
  claim_text: z.string().min(1).max(320),
  fact_id: z.string().min(1),
});

export type DraftClaimRef = z.infer<typeof DraftClaimRefSchema>;

export const DraftSlotSchema = z.object({
  text: z.string().min(1).max(400),
  fact_id: z.string().min(1).nullable(),
});

export type DraftSlot = z.infer<typeof DraftSlotSchema>;

export const DraftGenerationResultSchema = z.object({
  prospect_id: z.string().min(1),
  subject: z.string().min(3).max(120),
  opener: DraftSlotSchema,
  bridge: DraftSlotSchema,
  claims: z.array(DraftClaimRefSchema).max(6),
});

export type DraftGenerationResult = z.infer<typeof DraftGenerationResultSchema>;

export const BatchDraftGenerationResponseSchema = z.object({
  drafts: z.array(DraftGenerationResultSchema).min(1).max(10),
});

export type BatchDraftGenerationResponse = z.infer<typeof BatchDraftGenerationResponseSchema>;

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface AiProviderResult {
  drafts: DraftGenerationResult[];
  usage: AiUsage;
  latencyMs: number;
  model: string;
}

export interface AiConclusionInput {
  businessId: string;
  opportunityId: string | null;
  provider: string;
  model: string;
  promptVersion: string;
  conclusionType: 'outreach_draft_slots' | 'template_fallback';
  payloadJson: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  cacheHit: boolean;
}

export type DraftOutcomeSource =
  | 'cloud_gemini'
  | 'cloud_groq'
  | 'local_ollama'
  | 'cache'
  | 'template_fallback';

export interface AiProviderErrorRecord {
  provider: string;
  code: string;
  message: string;
  retryable: boolean;
}

export interface ProspectDraftOutcome {
  prospectId: string;
  cacheKey: string;
  cacheHit: boolean;
  source: DraftOutcomeSource;
  modelUsed: string;
  result: DraftGenerationResult;
  conclusion: AiConclusionInput;
  validationErrors: string[];
}

export const WebsiteDisambiguationResultSchema = z.object({
  official_url: z.string().url().nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().min(1).max(200),
  matched_brand_alias: z.string().min(1).max(120).nullable().optional(),
});

export type WebsiteDisambiguationResult = z.infer<typeof WebsiteDisambiguationResultSchema>;

export const ExtractedSnippetEmailSchema = z.object({
  email: z.string().email(),
  source_url: z.string().url().nullable().optional(),
  role_hint: z.enum(['general', 'owner', 'support', 'sales', 'booking', 'other']).optional(),
});

export const SnippetEmailExtractionSchema = z.object({
  emails: z.array(ExtractedSnippetEmailSchema).max(10),
});

export type ExtractedSnippetEmail = z.infer<typeof ExtractedSnippetEmailSchema>;
export type SnippetEmailExtractionResult = z.infer<typeof SnippetEmailExtractionSchema>;
