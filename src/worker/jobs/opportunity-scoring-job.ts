import { evaluateBusinessOpportunities } from '../../core/opportunity/engine';
import type {
  OpportunityEvidenceInput,
  OpportunityFactInput,
} from '../../core/opportunity/types';
import { computeDeterministicLeadScore } from '../../core/scoring/engine';
import type { SqliteDatabase } from '../../db/client';
import { BusinessRepository } from '../../db/repo/business-repo';
import { CampaignRepository } from '../../db/repo/campaign-repo';
import { CategoryRepository } from '../../db/repo/category-repo';
import { ContactPointRepository } from '../../db/repo/contact-repo';
import { EvidenceRepository } from '../../db/repo/evidence-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { IntelQueryRepository } from '../../db/repo/intel-query-repo';
import { LearningRepository } from '../../db/repo/learning-repo';
import { OpportunityRepository } from '../../db/repo/opportunity-repo';
import { PlaybookRepository } from '../../db/repo/playbook-repo';
import { ResearchBundleRepository } from '../../db/repo/research-bundle-repo';
import { ScoreRepository } from '../../db/repo/score-repo';
import { ServiceOpportunityRepository } from '../../db/repo/service-opportunity-repo';
import { ServiceRepository } from '../../db/repo/service-repo';
import type { CategoryDefinition } from '../../shared/schemas';
import type { MemoryGuard } from '../memory-guard';

const BATCH_SIZE = 50;

export class NonRetryableJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableJobError';
  }
}

export interface OpportunityMatchJobPayload {
  campaignId?: string | null;
  businessId?: string;
  limit?: number;
}

export interface ScoringRunJobPayload {
  campaignId?: string | null;
  businessId?: string;
  limit?: number;
}

export interface ScoringProgressReporter {
  onProgress: (event: {
    campaignId?: string;
    businessId?: string;
    stage: 'opportunity.match' | 'scoring.run';
    processed: number;
    total: number;
    status: 'queued' | 'running' | 'completed' | 'failed';
    message?: string;
  }) => void;
}

function parseIdArray(jsonText: string): string[] {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

function resolveTargetBusinessIds(
  db: SqliteDatabase,
  payload: { campaignId?: string | null; businessId?: string; limit?: number },
): string[] {
  if (payload.businessId) {
    const bizRepo = new BusinessRepository(db);
    const biz = bizRepo.getById(payload.businessId);
    if (!biz) {
      throw new NonRetryableJobError(`Business ${payload.businessId} not found`);
    }
    return [biz.id];
  }

  if (payload.campaignId) {
    const campaignRepo = new CampaignRepository(db);
    const campaign = campaignRepo.getById(payload.campaignId);
    if (!campaign) {
      throw new NonRetryableJobError(`Campaign ${payload.campaignId} not found`);
    }
    const bundleRepo = new ResearchBundleRepository(db);
    return bundleRepo.listCampaignBusinessIdsForResearch(
      payload.campaignId,
      payload.limit ?? 500,
      false,
    );
  }

  throw new NonRetryableJobError('Job requires either campaignId or businessId');
}

async function waitIfMemoryPaused(
  memoryGuard: MemoryGuard | undefined,
  signal: AbortSignal,
): Promise<void> {
  if (!memoryGuard) return;
  while (memoryGuard.sample().paused) {
    if (signal.aborted) {
      throw new Error('Cancelled while waiting for free system memory');
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Executes durable, idempotent 'opportunity.match' across bounded business batches
 * using existing playbook definitions and Phase 3 observed facts/evidence.
 */
export async function executeOpportunityMatchJob(
  db: SqliteDatabase,
  deps: {
    categories: readonly CategoryDefinition[];
    memoryGuard?: MemoryGuard;
    reporter?: ScoringProgressReporter;
  },
  payload: OpportunityMatchJobPayload,
  signal: AbortSignal,
): Promise<{ processed: number; total: number; updatedBusinesses: number }> {
  const businessIds = resolveTargetBusinessIds(db, payload);
  const serviceRepo = new ServiceRepository(db);
  const playbookRepo = new PlaybookRepository(db);
  const campaignRepo = new CampaignRepository(db);
  const businessRepo = new BusinessRepository(db);
  const factRepo = new FactRepository(db);
  const evidenceRepo = new EvidenceRepository(db);
  const contactRepo = new ContactPointRepository(db);
  const oppRepo = new OpportunityRepository(db);
  const intelRepo = new IntelQueryRepository(db);

  const services = serviceRepo.list();
  let effectiveCategories = [...deps.categories];
  try {
    const dbCats = new CategoryRepository(db).listAll();
    const byCode = new Map(effectiveCategories.map((c) => [c.code, c]));
    for (const c of dbCats) {
      byCode.set(c.code, {
        code: c.code,
        name: c.name,
        description: c.description,
        active: c.active,
        osmTags: c.osmTags,
      });
    }
    effectiveCategories = Array.from(byCode.values());
  } catch {
    // Fallback cleanly if category table unavailable
  }
  const playbooks = playbookRepo.list(effectiveCategories, services);
  const serviceOpportunityRules = new ServiceOpportunityRepository(db).listActive();
  const playbookByCat = new Map(playbooks.map((p) => [p.categoryCode, p]));
  const campaign = payload.campaignId ? campaignRepo.getById(payload.campaignId) : null;
  const campaignServiceCodes = campaign?.config.serviceCodes ?? [];

  const total = businessIds.length;
  let processed = 0;
  let updatedBusinesses = 0;

  deps.reporter?.onProgress({
    ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
    ...(payload.businessId ? { businessId: payload.businessId } : {}),
    stage: 'opportunity.match',
    processed: 0,
    total,
    status: 'running',
  });

  for (let i = 0; i < businessIds.length; i += BATCH_SIZE) {
    if (signal.aborted) {
      throw new Error('Opportunity match job cancelled');
    }
    await waitIfMemoryPaused(deps.memoryGuard, signal);

    const batch = businessIds.slice(i, i + BATCH_SIZE);
    for (const businessId of batch) {
      if (signal.aborted) {
        throw new Error('Opportunity match job cancelled');
      }

      const business = businessRepo.getById(businessId);
      if (!business) continue;

      const playbook = playbookByCat.get(business.categoryCode) ?? null;
      const factsRaw = factRepo.listByBusiness(businessId);
      const activeFacts: OpportunityFactInput[] = factsRaw
        .filter((f) => f.status === 'observed' || f.status === 'verified')
        .map((f) => ({
          id: f.id,
          key: f.key,
          valueJson: f.valueJson,
          status: f.status,
          evidenceIds: parseIdArray(f.evidenceIdsJson),
          confirmedBy: f.confirmedBy,
          sourceRank: f.sourceRank,
          hasConflict: f.hasConflict,
          createdAt: f.createdAt,
        }));

      const evidenceRaw = evidenceRepo.listByBusiness(businessId, 300);
      const evidenceInputs: OpportunityEvidenceInput[] = evidenceRaw.map((e) => ({
        id: e.id,
        kind: e.kind,
        url: e.url,
        observedAt: e.observedAt,
      }));

      const contacts = contactRepo.listByBusiness(businessId);
      const usableContactCount = contacts.filter(
        (c) => !c.suppressed && c.verificationLevel !== 'invalid',
      ).length;

      const siteSummary = intelRepo.resolveEffectiveWebsiteClassification(businessId);

      const engineRes = evaluateBusinessOpportunities({
        business: {
          businessId,
          displayName: business.displayName,
          categoryCode: business.categoryCode,
          city: business.city,
          state: business.state,
          countryCode: business.countryCode,
          addressJson: business.addressJson,
          websiteClassification: siteSummary.classification,
          usableContactCount,
          hasOfficialWebsiteVerified: siteSummary.hasOfficialVerified,
        },
        playbook,
        activeServices: services,
        campaignServiceCodes,
        serviceOpportunityRules,
        activeFacts,
        evidence: evidenceInputs,
      });

      const syncRes = oppRepo.syncBusinessOpportunities(businessId, engineRes.opportunities);
      if (syncRes.changed) {
        updatedBusinesses += 1;
      }

      processed += 1;
    }

    deps.reporter?.onProgress({
      ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
      ...(payload.businessId ? { businessId: payload.businessId } : {}),
      stage: 'opportunity.match',
      processed,
      total,
      status: 'running',
    });
  }

  deps.reporter?.onProgress({
    ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
    ...(payload.businessId ? { businessId: payload.businessId } : {}),
    stage: 'opportunity.match',
    processed,
    total,
    status: 'completed',
    message: `Matched opportunities for ${processed}/${total} business(es)`,
  });

  return { processed, total, updatedBusinesses };
}

/**
 * Executes durable, idempotent 'scoring.run' across bounded business batches,
 * persisting explainable versioned scores only when input fingerprints change.
 */
export async function executeScoringRunJob(
  db: SqliteDatabase,
  deps: {
    categories: readonly CategoryDefinition[];
    memoryGuard?: MemoryGuard;
    reporter?: ScoringProgressReporter;
  },
  payload: ScoringRunJobPayload,
  signal: AbortSignal,
): Promise<{ processed: number; total: number; recalculatedCount: number }> {
  const businessIds = resolveTargetBusinessIds(db, payload);
  const activeCatCodes = new Set(
    deps.categories.filter((c) => c.active).map((c) => c.code),
  );
  try {
    for (const c of new CategoryRepository(db).listAll()) {
      if (c.active) {
        activeCatCodes.add(c.code);
      }
    }
  } catch {
    // Fallback cleanly
  }

  const campaignRepo = new CampaignRepository(db);
  const serviceRepo = new ServiceRepository(db);
  const businessRepo = new BusinessRepository(db);
  const oppRepo = new OpportunityRepository(db);
  const contactRepo = new ContactPointRepository(db);
  const scoreRepo = new ScoreRepository(db);
  const intelRepo = new IntelQueryRepository(db);
  const activeWeights = new LearningRepository(db).getActiveWeightsConfig();

  const campaign = payload.campaignId ? campaignRepo.getById(payload.campaignId) : null;
  const services = serviceRepo.list();
  const serviceIdByCode = new Map(services.filter((s) => s.active).map((s) => [s.code, s.id]));
  const campaignServiceIds = (campaign?.config.serviceCodes ?? [])
    .map((code) => serviceIdByCode.get(code))
    .filter((id): id is string => Boolean(id));

  const targetAreas = campaign
    ? intelRepo.listDistinctTargetAreaBboxesForCampaign(campaign.config.locations)
    : [];

  const total = businessIds.length;
  let processed = 0;
  let recalculatedCount = 0;

  deps.reporter?.onProgress({
    ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
    ...(payload.businessId ? { businessId: payload.businessId } : {}),
    stage: 'scoring.run',
    processed: 0,
    total,
    status: 'running',
  });

  for (let i = 0; i < businessIds.length; i += BATCH_SIZE) {
    if (signal.aborted) {
      throw new Error('Scoring job cancelled');
    }
    await waitIfMemoryPaused(deps.memoryGuard, signal);

    const batch = businessIds.slice(i, i + BATCH_SIZE);
    for (const businessId of batch) {
      if (signal.aborted) {
        throw new Error('Scoring job cancelled');
      }

      const details = businessRepo.getBusinessDetails(businessId);
      if (!details) continue;

      const opps = oppRepo.listByBusiness(businessId, false).map((o) => ({
        id: o.id,
        code: o.code,
        title: o.title,
        serviceId: o.serviceId,
        confidence: o.confidence,
        inferred: o.inferred,
      }));

      const contacts = contactRepo.listByBusiness(businessId).map((c) => ({
        id: c.id,
        type: c.type,
        valueNorm: c.valueNorm,
        verificationLevel: c.verificationLevel,
        suppressed: c.suppressed,
        sourceEvidenceId: c.sourceEvidenceId,
      }));

      const siteSummary = intelRepo.resolveEffectiveWebsiteClassification(businessId);

      // Include 'website' source code if an official website evidence exists
      const primarySourceCodes = [...new Set(details.sources.map((s) => s.sourceCode))];

      const scoreRes = computeDeterministicLeadScore({
        business: {
          businessId,
          categoryCode: details.business.categoryCode,
          categoryIsActive: activeCatCodes.has(details.business.categoryCode),
          city: details.business.city,
          state: details.business.state,
          countryCode: details.business.countryCode,
          lat: details.business.lat,
          lon: details.business.lon,
          addressJson: details.business.addressJson,
          websiteClassification: siteSummary.classification,
          websiteHasCheckedFact: siteSummary.hasCheckedFact,
          primarySourceCodes,
        },
        campaignId: campaign?.id ?? null,
        campaignServiceIds,
        opportunities: opps,
        contacts,
        targetAreas,
        weightsConfig: activeWeights,
      });

      const persisted = scoreRepo.recordScore(scoreRes);
      if (persisted.recalculated) {
        recalculatedCount += 1;
      }

      processed += 1;
    }

    deps.reporter?.onProgress({
      ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
      ...(payload.businessId ? { businessId: payload.businessId } : {}),
      stage: 'scoring.run',
      processed,
      total,
      status: 'running',
    });
  }

  deps.reporter?.onProgress({
    ...(payload.campaignId ? { campaignId: payload.campaignId } : {}),
    ...(payload.businessId ? { businessId: payload.businessId } : {}),
    stage: 'scoring.run',
    processed,
    total,
    status: 'completed',
    message: `Scored ${processed}/${total} business(es) (${recalculatedCount} recalculated)`,
  });

  return { processed, total, recalculatedCount };
}
