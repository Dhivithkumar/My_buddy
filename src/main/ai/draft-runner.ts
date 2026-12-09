import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_OLLAMA_MODEL,
  PROMPT_VERSION,
  type AiCacheStore,
  type AiProviderAdapter,
  type AiProviderErrorRecord,
} from '../../core/ai';
import { nowIsoUtc } from '../../core/ids';
import { computeDeterministicFingerprint } from '../../core/opportunity/validation';
import {
  buildMultichannelDraftBundle,
  generatePreparedDraftsForTargets,
  type DraftGenerationTarget,
  type MultichannelDraftBundle,
} from '../../core/outreach';
import type { SqliteDatabase } from '../../db/client';
import { AiRepository } from '../../db/repo/ai-repo';
import { AuditRepository } from '../../db/repo/audit-repo';
import { BusinessRepository } from '../../db/repo/business-repo';
import { ContactPointRepository } from '../../db/repo/contact-repo';
import { CrmRepository } from '../../db/repo/crm-repo';
import { DraftRepository } from '../../db/repo/draft-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { OpportunityRepository } from '../../db/repo/opportunity-repo';
import { ServiceRepository } from '../../db/repo/service-repo';
import { SettingRepository } from '../../db/repo/setting-repo';
import { WebsiteRepository } from '../../db/repo/website-repo';
import {
  ProfileSettingsSchema,
  type GenerateBatchDraftsInput,
  type GenerateBusinessDraftInput,
} from '../../shared/schemas';
import type { DraftProgressEvent, DraftRecord, OutboxRowItem } from '../../shared/types';
import type { GlobalRateGovernor } from '../../worker/governor';
import type { MainSecretVault } from '../gmail/token-store';
import { GeminiApiClient } from './gemini-client';
import { GroqApiClient } from './groq-client';
import { OllamaClient, type OllamaResourceGuards } from './ollama-client';

export interface GenerateDraftsBatchSummary {
  campaignId?: string;
  businessId?: string;
  drafts: OutboxRowItem[];
  totalInputTokens: number;
  totalOutputTokens: number;
  cacheHits: number;
  cloudCalls: number;
  fallbackCount: number;
  providerErrors?: AiProviderErrorRecord[];
}

export class MainDraftRunner {
  private readonly aiRepo: AiRepository;
  private readonly auditRepo: AuditRepository;
  private readonly businessRepo: BusinessRepository;
  private readonly contactRepo: ContactPointRepository;
  private readonly crmRepo: CrmRepository;
  private readonly draftRepo: DraftRepository;
  private readonly factRepo: FactRepository;
  private readonly opportunityRepo: OpportunityRepository;
  private readonly serviceRepo: ServiceRepository;
  private readonly settingRepo: SettingRepository;
  private readonly websiteRepo: WebsiteRepository;

  constructor(
    private readonly db: SqliteDatabase,
    private readonly secretVault: MainSecretVault,
    private readonly governor?: GlobalRateGovernor,
    private readonly ollamaGuards?: Partial<OllamaResourceGuards>,
    private readonly fetchImpl?: typeof fetch,
  ) {
    this.aiRepo = new AiRepository(db);
    this.auditRepo = new AuditRepository(db);
    this.businessRepo = new BusinessRepository(db);
    this.contactRepo = new ContactPointRepository(db);
    this.crmRepo = new CrmRepository(db);
    this.draftRepo = new DraftRepository(db);
    this.factRepo = new FactRepository(db);
    this.opportunityRepo = new OpportunityRepository(db);
    this.serviceRepo = new ServiceRepository(db);
    this.settingRepo = new SettingRepository(db);
    this.websiteRepo = new WebsiteRepository(db);
  }

  private resolveProvider(preferredModel?: string): {
    provider: AiProviderAdapter | null;
    providers: AiProviderAdapter[];
    providerName: string;
    aiEnabled: boolean;
    model: string;
  } {
    const meta = this.settingRepo.getAiSettingsMeta();
    const groqSettings = this.settingRepo.getGroqSettings();
    const ollama = this.settingRepo.getOllamaSettings();

    if (meta.provider === 'template_only') {
      return {
        provider: null,
        providers: [],
        providerName: 'template',
        aiEnabled: false,
        model: preferredModel?.trim() || meta.model || DEFAULT_GEMINI_MODEL,
      };
    }

    const buildOptionalOllama = (): OllamaClient | null => {
      if (!ollama.enabled) {
        return null;
      }
      const client = new OllamaClient({
        endpoint: ollama.endpoint,
        model: ollama.model || DEFAULT_OLLAMA_MODEL,
        fetchImpl: this.fetchImpl,
        guards: this.ollamaGuards,
      });
      return client.checkResourceEligibility().ready ? client : null;
    };

    const buildOptionalGroq = (overrideModel?: string): GroqApiClient | null => {
      if (!groqSettings.enabled && meta.provider !== 'groq') {
        return null;
      }
      const groqKey = this.secretVault.getGroqApiKey();
      if (!groqKey) {
        return null;
      }
      return new GroqApiClient({
        apiKey: groqKey,
        model: overrideModel || groqSettings.model || DEFAULT_GROQ_MODEL,
        governor: this.governor,
        fetchImpl: this.fetchImpl,
      });
    };

    if (meta.provider === 'ollama') {
      const ollamaClient = buildOptionalOllama();
      if (ollamaClient) {
        return {
          provider: ollamaClient,
          providers: [ollamaClient],
          providerName: 'ollama',
          aiEnabled: true,
          model: ollamaClient.model,
        };
      }
      return {
        provider: null,
        providers: [],
        providerName: 'template',
        aiEnabled: false,
        model: ollama.model || DEFAULT_OLLAMA_MODEL,
      };
    }

    if (meta.provider === 'groq') {
      const providers: AiProviderAdapter[] = [];
      const groqClient = buildOptionalGroq(preferredModel?.trim());
      if (groqClient) {
        providers.push(groqClient);
      }
      const ollamaClient = buildOptionalOllama();
      if (ollamaClient) {
        providers.push(ollamaClient);
      }
      const lead = providers[0] ?? null;
      return {
        provider: lead,
        providers,
        providerName: lead?.id ?? 'template',
        aiEnabled: providers.length > 0,
        model: lead?.model ?? groqSettings.model ?? DEFAULT_GROQ_MODEL,
      };
    }

    // Default priority chain: 1. Gemini -> 2. Groq (if enabled & key set) -> 3. Optional Ollama -> 4. Template fallback
    const providers: AiProviderAdapter[] = [];
    const geminiKey = this.secretVault.getGeminiApiKey();
    const geminiModel = preferredModel?.trim() || meta.model || DEFAULT_GEMINI_MODEL;
    if (geminiKey) {
      providers.push(
        new GeminiApiClient({
          apiKey: geminiKey,
          model: geminiModel,
          governor: this.governor,
          fetchImpl: this.fetchImpl,
        }),
      );
    }

    const groqClient = buildOptionalGroq();
    if (groqClient) {
      providers.push(groqClient);
    }

    const ollamaClient = buildOptionalOllama();
    if (ollamaClient) {
      providers.push(ollamaClient);
    }

    const lead = providers[0] ?? null;
    return {
      provider: lead,
      providers,
      providerName: lead?.id ?? 'template',
      aiEnabled: providers.length > 0,
      model: lead?.model ?? geminiModel,
    };
  }

  private createCacheStore(defaultProviderName: string): AiCacheStore {
    return {
      get: (cacheKey: string) => this.aiRepo.getCachedDraft(cacheKey),
      set: (entry) => {
        this.aiRepo.putCachedDraft({
          cacheKey: entry.cacheKey,
          factIds: entry.factIds ? [...entry.factIds] : [],
          promptVersion: entry.promptVersion || PROMPT_VERSION,
          responseJson: entry.responseJson,
          provider: entry.provider ?? defaultProviderName,
          model: entry.model,
        });
      },
    };
  }

  async generateForBusiness(
    rawInput: GenerateBusinessDraftInput,
    onProgress?: (event: DraftProgressEvent) => void,
  ): Promise<GenerateDraftsBatchSummary> {
    const business = this.businessRepo.getById(rawInput.businessId);
    if (!business || business.mergedIntoId) {
      throw new Error(`Business not found or merged: ${rawInput.businessId}`);
    }

    onProgress?.({
      businessId: business.id,
      processed: 0,
      total: 1,
      status: 'running',
      message: `Generating draft for ${business.displayName}...`,
    });

    const baseProfile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const profile = {
      ...baseProfile,
      writingTone: rawInput.tone ?? baseProfile.writingTone,
      defaultLanguage: rawInput.language ?? baseProfile.defaultLanguage,
    };

    const websites = this.websiteRepo.listByBusiness(business.id);
    const websiteClassification = websites[0]?.classification ?? 'INSUFFICIENT_EVIDENCE';
    const facts = this.factRepo.listByBusiness(business.id);
    const contacts = this.contactRepo.listByBusiness(business.id);
    const opportunities = this.opportunityRepo.listByBusiness(business.id, false);
    const selectedOpportunity = rawInput.opportunityId
      ? (opportunities.find((o) => o.id === rawInput.opportunityId) ?? opportunities[0] ?? null)
      : (opportunities[0] ?? null);

    const services = this.serviceRepo.list();
    const activeServices = services.filter((s) => s.active);
    const service = selectedOpportunity?.serviceId
      ? (services.find((s) => s.id === selectedOpportunity.serviceId) ?? null)
      : (activeServices.find((s) => s.portfolioUrls.length > 0) ?? activeServices[0] ?? null);

    const filteredContacts = rawInput.contactPointId
      ? contacts.filter((c) => c.id === rawInput.contactPointId)
      : contacts;

    const target: DraftGenerationTarget = {
      business,
      websiteClassification,
      facts,
      contacts: filteredContacts.length > 0 ? filteredContacts : contacts,
      opportunity: selectedOpportunity,
      service,
      campaignId: null,
    };

    const { provider, providers, providerName, aiEnabled, model } = this.resolveProvider();
    const generated = await generatePreparedDraftsForTargets({
      targets: [target],
      profile,
      provider,
      providers,
      aiEnabled,
      preferredModel: model,
      cacheStore: this.createCacheStore(providerName),
      nowIso: nowIsoUtc(),
    });

    const hydratedDrafts: OutboxRowItem[] = [];
    for (const bundle of generated.prepared) {
      const conclusionId = this.aiRepo.recordConclusion({
        ...bundle.conclusion,
        inputHash: computeDeterministicFingerprint({
          businessId: bundle.businessId,
          factIds: bundle.factIdsCited,
          opportunityId: bundle.opportunityId,
        }),
      });
      const saved = this.draftRepo.savePreparedDraft({
        prepared: bundle,
        aiConclusionId: conclusionId,
      });
      this.crmRepo.recordPhase5LifecycleEvent(bundle.businessId, {
        kind: 'draft_generated',
        draftId: saved.id,
        subject: saved.subject,
        modelUsed: bundle.modelUsed,
      });
      this.auditRepo.record({
        actor: 'system',
        action: 'draft.generated',
        entity: 'draft',
        entityId: saved.id,
        after: {
          source: bundle.source,
          modelUsed: bundle.modelUsed,
          claimCount: bundle.claims.length,
        },
      });
      const item = this.draftRepo.getOutboxRow(saved.id, profile);
      if (item) {
        hydratedDrafts.push(item);
      }
    }

    onProgress?.({
      businessId: business.id,
      processed: 1,
      total: 1,
      status: 'completed',
      usedFallback: generated.fallbackCount > 0,
      message:
        generated.fallbackCount > 0
          ? 'Draft created using deterministic template fallback.'
          : 'Draft generated and ready for claim review.',
    });

    return {
      businessId: business.id,
      drafts: hydratedDrafts,
      totalInputTokens: generated.totalInputTokens,
      totalOutputTokens: generated.totalOutputTokens,
      cacheHits: generated.cacheHits,
      cloudCalls: generated.cloudCalls,
      fallbackCount: generated.fallbackCount,
      providerErrors: generated.providerErrors,
    };
  }

  async generateForCampaignBatch(
    rawInput: GenerateBatchDraftsInput,
    onProgress?: (event: DraftProgressEvent) => void,
  ): Promise<GenerateDraftsBatchSummary> {
    const limit = Math.max(1, Math.min(50, rawInput.limit ?? 10));
    const candidateRows = this.db
      .prepare<[string, number], { business_id: string }>(
        `SELECT cb.business_id
         FROM campaign_business cb
         JOIN business b ON b.id = cb.business_id
         LEFT JOIN score sc ON sc.business_id = b.id AND sc.is_current = 1
         WHERE cb.campaign_id = ?
           AND b.merged_into_id IS NULL
           AND b.do_not_contact = 0
           AND NOT EXISTS (
             SELECT 1 FROM draft d
             WHERE d.business_id = b.id
               AND d.channel = 'email'
               AND d.status IN ('DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'SENT')
           )
         ORDER BY COALESCE(sc.displayed_total, 0) DESC, cb.added_at ASC
         LIMIT ?`,
      )
      .all(rawInput.campaignId, limit);

    if (candidateRows.length === 0) {
      onProgress?.({
        campaignId: rawInput.campaignId,
        processed: 0,
        total: 0,
        status: 'completed',
        message: 'No eligible prospects without existing drafts in this campaign.',
      });
      return {
        campaignId: rawInput.campaignId,
        drafts: [],
        totalInputTokens: 0,
        totalOutputTokens: 0,
        cacheHits: 0,
        cloudCalls: 0,
        fallbackCount: 0,
      };
    }

    onProgress?.({
      campaignId: rawInput.campaignId,
      processed: 0,
      total: candidateRows.length,
      status: 'running',
      message: `Generating drafts for ${candidateRows.length} prospects...`,
    });

    const baseProfile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const profile = {
      ...baseProfile,
      writingTone: rawInput.tone ?? baseProfile.writingTone,
      defaultLanguage: rawInput.language ?? baseProfile.defaultLanguage,
    };

    return this.executeTargetsBatch({
      businessIds: candidateRows.map((r) => r.business_id),
      campaignId: rawInput.campaignId,
      profile,
      onProgress,
    });
  }

  /**
   * Reuses the shared Phase 5 AI slot-filling & batch pipeline for Phase 6b Daily Lead Drop
   * top-scored eligible fresh prospects.
   */
  async generateDraftsForDailyLeadDrop(input: {
    businessIds: readonly string[];
    onProgress?: (ev: DraftProgressEvent) => void;
  }): Promise<GenerateDraftsBatchSummary> {
    const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const undraftedIds = input.businessIds.filter((bizId) => {
      const existing = this.db
        .prepare<[string], { id: string }>(
          `SELECT id FROM draft
           WHERE business_id = ?
             AND channel = 'email'
             AND status IN ('DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'SENT')
           LIMIT 1`,
        )
        .get(bizId);
      return !existing;
    });

    if (undraftedIds.length === 0) {
      return {
        drafts: [],
        totalInputTokens: 0,
        totalOutputTokens: 0,
        cacheHits: 0,
        cloudCalls: 0,
        fallbackCount: 0,
      };
    }

    return this.executeTargetsBatch({
      businessIds: undraftedIds,
      profile,
      onProgress: input.onProgress,
    });
  }

  private async executeTargetsBatch(params: {
    businessIds: readonly string[];
    campaignId?: string;
    profile: ReturnType<typeof ProfileSettingsSchema.parse>;
    onProgress?: (ev: DraftProgressEvent) => void;
  }): Promise<GenerateDraftsBatchSummary> {
    const { businessIds, campaignId, profile, onProgress } = params;
    onProgress?.({
      ...(campaignId ? { campaignId } : {}),
      processed: 0,
      total: businessIds.length,
      status: 'running',
      message: `Generating drafts for ${businessIds.length} prospects...`,
    });

    const services = this.serviceRepo.list();
    const activeServices = services.filter((s) => s.active);
    const serviceById = new Map(services.map((s) => [s.id, s]));
    const defaultService =
      activeServices.find((s) => s.portfolioUrls.length > 0) ?? activeServices[0] ?? null;

    const targets: DraftGenerationTarget[] = [];
    for (const businessId of businessIds) {
      const business = this.businessRepo.getById(businessId);
      if (!business) continue;
      const websites = this.websiteRepo.listByBusiness(business.id);
      const facts = this.factRepo.listByBusiness(business.id);
      const contacts = this.contactRepo.listByBusiness(business.id);
      const opportunities = this.opportunityRepo.listByBusiness(business.id, false);
      const opp = opportunities[0] ?? null;
      const service = opp?.serviceId
        ? (serviceById.get(opp.serviceId) ?? defaultService)
        : defaultService;

      targets.push({
        business,
        websiteClassification: websites[0]?.classification ?? 'INSUFFICIENT_EVIDENCE',
        facts,
        contacts,
        opportunity: opp,
        service,
        campaignId: campaignId ?? null,
      });
    }

    const { provider, providers, providerName, aiEnabled, model } = this.resolveProvider();
    const generated = await generatePreparedDraftsForTargets({
      targets,
      profile,
      provider,
      providers,
      aiEnabled,
      preferredModel: model,
      cacheStore: this.createCacheStore(providerName),
      nowIso: nowIsoUtc(),
    });

    const drafts: OutboxRowItem[] = [];
    for (let i = 0; i < generated.prepared.length; i++) {
      const bundle = generated.prepared[i]!;
      const conclusionId = this.aiRepo.recordConclusion({
        ...bundle.conclusion,
        inputHash: computeDeterministicFingerprint({
          businessId: bundle.businessId,
          factIds: bundle.factIdsCited,
          opportunityId: bundle.opportunityId,
        }),
      });
      const saved = this.draftRepo.savePreparedDraft({
        prepared: bundle,
        aiConclusionId: conclusionId,
      });
      this.crmRepo.recordPhase5LifecycleEvent(bundle.businessId, {
        kind: 'draft_generated',
        draftId: saved.id,
        subject: saved.subject,
        modelUsed: bundle.modelUsed,
      });
      this.auditRepo.record({
        actor: 'system',
        action: 'draft.generated_batch',
        entity: 'draft',
        entityId: saved.id,
        after: {
          ...(campaignId ? { campaignId } : {}),
          source: bundle.source,
          modelUsed: bundle.modelUsed,
        },
      });
      const item = this.draftRepo.getOutboxRow(saved.id, profile);
      if (item) {
        drafts.push(item);
      }
      onProgress?.({
        ...(campaignId ? { campaignId } : {}),
        businessId: bundle.businessId,
        processed: i + 1,
        total: generated.prepared.length,
        status: i + 1 === generated.prepared.length ? 'completed' : 'running',
        usedFallback: generated.fallbackCount > 0,
      });
    }

    return {
      ...(campaignId ? { campaignId } : {}),
      drafts,
      totalInputTokens: generated.totalInputTokens,
      totalOutputTokens: generated.totalOutputTokens,
      cacheHits: generated.cacheHits,
      cloudCalls: generated.cloudCalls,
      fallbackCount: generated.fallbackCount,
      providerErrors: generated.providerErrors,
    };
  }

  generateMultichannelDraft(input: {
    businessId: string;
    channel: 'whatsapp' | 'call';
    followUpLine?: string | null;
  }): { draft: DraftRecord; bundle: MultichannelDraftBundle } {
    const business = this.businessRepo.getById(input.businessId);
    if (!business || business.mergedIntoId) {
      throw new Error(`Business not found or merged: ${input.businessId}`);
    }

    const profile = this.settingRepo.getProfile() ?? ProfileSettingsSchema.parse({});
    const facts = this.factRepo.listByBusiness(business.id);
    const opportunities = this.opportunityRepo.listByBusiness(business.id, false);
    const contacts = this.contactRepo.listByBusiness(business.id);
    const phoneContact =
      contacts.find((c) => c.type === 'whatsapp' || c.type === 'phone') ?? null;

    const bundle = buildMultichannelDraftBundle({
      channel: input.channel,
      business,
      facts,
      opportunity: opportunities[0] ?? null,
      senderName: profile.yourName || profile.businessName || 'My Buddy AI',
      senderBusinessName: profile.businessName || 'My Buddy AI',
      verifiedPhone: business.primaryPhoneE164 ?? phoneContact?.value ?? null,
      followUpLine: input.followUpLine ?? null,
    });

    const draft = this.draftRepo.saveMultichannelDraft({
      businessId: business.id,
      opportunityId: opportunities[0]?.id ?? null,
      contactPointId: phoneContact?.id ?? null,
      channel: bundle.channel,
      tone: profile.writingTone,
      language: profile.defaultLanguage,
      subject: bundle.subject,
      body: bundle.body,
      claims: bundle.claims,
    });

    this.auditRepo.record({
      actor: 'human',
      action: `draft.generated_${bundle.channel}`,
      entity: 'draft',
      entityId: draft.id,
      after: {
        businessId: business.id,
        channel: bundle.channel,
        claimCount: bundle.claims.length,
      },
    });

    return { draft, bundle };
  }
}
