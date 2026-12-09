import type { Dispatcher } from 'undici';
import type {
  SnippetEmailExtractionInput,
  WebsiteDisambiguationInput,
} from '../../core/ai/prompts';
import type {
  SnippetEmailExtractionResult,
  WebsiteDisambiguationResult,
} from '../../core/ai/schemas';
import type { SqliteDatabase } from '../../db/client';
import { ContactPointRepository } from '../../db/repo/contact-repo';
import { FactRepository } from '../../db/repo/fact-repo';
import { IntelQueryRepository } from '../../db/repo/intel-query-repo';
import { OpportunityRepository } from '../../db/repo/opportunity-repo';
import { ResearchBundleRepository } from '../../db/repo/research-bundle-repo';
import { ScoreRepository } from '../../db/repo/score-repo';
import type { CampaignRecord, CategoryDefinition } from '../../shared/schemas';
import type { SourceCoverageStats } from '../../shared/types';
import type { GlobalRateGovernor } from '../governor';
import type { MemoryGuard } from '../memory-guard';
import type { DnsAndTlsAdapter } from '../webintel/dns-tls';
import { researchBusinessWebPresence } from '../webintel/research-pipeline';
import { executeOpportunityMatchJob, executeScoringRunJob } from './opportunity-scoring-job';

export interface CampaignQualificationSummary {
  qualifiedMatchedCount: number;
  rawCheckedCount: number;
  sourceCoverage: Record<string, SourceCoverageStats>;
}

const SAFE_MAX_QUALIFY_LIMIT = 1500;

export interface QualificationAiHandlers {
  aiDisambiguateWebsite?: (
    input: WebsiteDisambiguationInput,
  ) => Promise<WebsiteDisambiguationResult | null>;
  aiExtractSnippetEmails?: (
    input: SnippetEmailExtractionInput,
  ) => Promise<SnippetEmailExtractionResult | null>;
}

let workerQualificationAiHandlers: QualificationAiHandlers = {};

export function setWorkerQualificationAiHandlers(handlers: QualificationAiHandlers): void {
  workerQualificationAiHandlers = { ...handlers };
}

function matchesWebsiteFilter(
  businessId: string,
  websiteFilter: CampaignRecord['config']['websiteFilter'],
  intelRepo: IntelQueryRepository,
  factRepo: FactRepository,
  oppRepo: OpportunityRepository,
): boolean {
  const siteSummary = intelRepo.resolveEffectiveWebsiteClassification(businessId);
  switch (websiteFilter) {
    case 'all':
      return true;
    case 'no_website_found':
      // Strict accuracy rule: INSUFFICIENT_EVIDENCE never counts as NO_WEBSITE_FOUND
      return siteSummary.classification === 'NO_WEBSITE_FOUND';
    case 'possibly_outdated':
      return siteSummary.classification === 'WEBSITE_POSSIBLY_OUTDATED';
    case 'inaccessible':
      return siteSummary.classification === 'WEBSITE_INACCESSIBLE';
    case 'exists':
      return (
        siteSummary.classification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
        siteSummary.classification === 'WEBSITE_FOUND_BUT_UNVERIFIED'
      );
    case 'no_booking': {
      const facts = factRepo.listByBusiness(businessId);
      const hasNoBookingFact = facts.some(
        (f) =>
          (f.status === 'observed' || f.status === 'verified') &&
          (f.key === 'website_has_booking_flow' || f.key === 'has_online_booking') &&
          f.valueJson.trim().toLowerCase() === 'false',
      );
      if (hasNoBookingFact) {
        return true;
      }
      const opps = oppRepo.listByBusiness(businessId, false);
      return opps.some(
        (o) => o.code.includes('booking') || o.title.toLowerCase().includes('booking'),
      );
    }
    default: {
      const _exhaustive: never = websiteFilter;
      return Boolean(_exhaustive);
    }
  }
}

function matchesContactRequirement(
  db: SqliteDatabase,
  businessId: string,
  requirement: CampaignRecord['config']['contactRequirement'],
  contactRepo: ContactPointRepository,
): boolean {
  if (requirement === 'any') {
    return true;
  }

  const contacts = contactRepo
    .listByBusiness(businessId)
    .filter((c) => !c.suppressed && c.verificationLevel !== 'invalid');
  const hasEmail = contacts.some((c) => c.type === 'email');
  const bizRow = db
    .prepare<[string], { primary_phone_e164: string | null }>(
      'SELECT primary_phone_e164 FROM business WHERE id = ?',
    )
    .get(businessId);
  const hasPhone =
    Boolean(bizRow?.primary_phone_e164) ||
    contacts.some((c) => c.type === 'phone' || c.type === 'whatsapp');

  if (requirement === 'email') return hasEmail;
  if (requirement === 'phone') return hasPhone;
  return hasEmail && hasPhone;
}

function matchesScoreThreshold(
  businessId: string,
  campaignId: string,
  minScore: number,
  scoreRepo: ScoreRepository,
): boolean {
  if (minScore <= 0) {
    return true;
  }
  const latest = scoreRepo.getCurrentScore(businessId, campaignId);
  return (latest?.displayedTotal ?? latest?.total ?? 0) >= minScore;
}

function isBusinessQualifiedForCampaign(
  db: SqliteDatabase,
  campaign: CampaignRecord,
  businessId: string,
  repos: {
    intelRepo: IntelQueryRepository;
    factRepo: FactRepository;
    oppRepo: OpportunityRepository;
    contactRepo: ContactPointRepository;
    scoreRepo: ScoreRepository;
  },
): boolean {
  const okWebsite = matchesWebsiteFilter(
    businessId,
    campaign.config.websiteFilter,
    repos.intelRepo,
    repos.factRepo,
    repos.oppRepo,
  );
  if (!okWebsite) {
    return false;
  }
  const okContact = matchesContactRequirement(
    db,
    businessId,
    campaign.config.contactRequirement,
    repos.contactRepo,
  );
  if (!okContact) {
    return false;
  }
  return matchesScoreThreshold(
    businessId,
    campaign.id,
    campaign.config.minScore,
    repos.scoreRepo,
  );
}

/**
 * Computes deduplicated per-source retrieved business counts for a campaign,
 * preserving existing status and qualified counts.
 */
export function syncCampaignSourceCoverageRetrieved(
  db: SqliteDatabase,
  campaignId: string,
  existingCoverage: Record<string, SourceCoverageStats> = {},
): Record<string, SourceCoverageStats> {
  const rows = db
    .prepare<[string], { source_code: string; retrieved: number }>(
      `SELECT s.code AS source_code, COUNT(DISTINCT cb.business_id) AS retrieved
       FROM campaign_business cb
       JOIN business_source_link bsl ON bsl.business_id = cb.business_id
       JOIN raw_record rr ON rr.id = bsl.raw_record_id
       JOIN source s ON s.id = rr.source_id
       WHERE cb.campaign_id = ?
       GROUP BY s.code`,
    )
    .all(campaignId);

  const coverage: Record<string, SourceCoverageStats> = { ...existingCoverage };
  for (const row of rows) {
    coverage[row.source_code] = {
      retrieved: row.retrieved,
      qualified: coverage[row.source_code]?.qualified ?? 0,
      status: coverage[row.source_code]?.status ?? 'ready',
    };
  }
  return coverage;
}

export function evaluateQualifiedMatchesForCampaign(
  db: SqliteDatabase,
  campaign: CampaignRecord,
  existingCoverage: Record<string, SourceCoverageStats> = {},
): CampaignQualificationSummary {
  const repos = {
    intelRepo: new IntelQueryRepository(db),
    factRepo: new FactRepository(db),
    oppRepo: new OpportunityRepository(db),
    contactRepo: new ContactPointRepository(db),
    scoreRepo: new ScoreRepository(db),
  };

  const campaignBusinesses = db
    .prepare<[string], { business_id: string; stage: string }>(
      `SELECT cb.business_id, cb.stage
       FROM campaign_business cb
       JOIN business b ON b.id = cb.business_id
       WHERE cb.campaign_id = ? AND b.merged_into_id IS NULL`,
    )
    .all(campaign.id);

  const sourceCounts = new Map<string, { retrieved: number; qualified: number }>();
  const sourceRows = db
    .prepare<[string], { business_id: string; source_code: string }>(
      `SELECT DISTINCT cb.business_id, s.code AS source_code
       FROM campaign_business cb
       JOIN business_source_link bsl ON bsl.business_id = cb.business_id
       JOIN raw_record rr ON rr.id = bsl.raw_record_id
       JOIN source s ON s.id = rr.source_id
       WHERE cb.campaign_id = ?`,
    )
    .all(campaign.id);

  const sourcesByBiz = new Map<string, string[]>();
  for (const row of sourceRows) {
    const list = sourcesByBiz.get(row.business_id) ?? [];
    list.push(row.source_code);
    sourcesByBiz.set(row.business_id, list);

    const entry = sourceCounts.get(row.source_code) ?? { retrieved: 0, qualified: 0 };
    entry.retrieved += 1;
    sourceCounts.set(row.source_code, entry);
  }

  let qualifiedMatchedCount = 0;
  let rawCheckedCount = 0;

  for (const row of campaignBusinesses) {
    if (row.stage === 'discovered') {
      continue;
    }
    rawCheckedCount += 1;

    if (isBusinessQualifiedForCampaign(db, campaign, row.business_id, repos)) {
      qualifiedMatchedCount += 1;
      for (const srcCode of sourcesByBiz.get(row.business_id) ?? []) {
        const entry = sourceCounts.get(srcCode);
        if (entry) {
          entry.qualified += 1;
        }
      }
    }
  }

  const coverage: Record<string, SourceCoverageStats> = { ...existingCoverage };
  for (const [sourceCode, counts] of sourceCounts.entries()) {
    coverage[sourceCode] = {
      retrieved: counts.retrieved,
      qualified: counts.qualified,
      status: coverage[sourceCode]?.status ?? 'ready',
    };
  }

  return {
    qualifiedMatchedCount,
    rawCheckedCount,
    sourceCoverage: coverage,
  };
}

/**
 * Researches, matches opportunities, and scores newly discovered businesses for a
 * `full_pipeline` campaign until either the qualified lead target is met or all
 * unresearched businesses in the batch are checked.
 */
export async function qualifyPendingCampaignBusinesses(
  db: SqliteDatabase,
  deps: {
    campaign: CampaignRecord;
    categories: readonly CategoryDefinition[];
    denylistDomains: ReadonlySet<string>;
    governor: GlobalRateGovernor;
    memoryGuard?: MemoryGuard;
    dnsTlsAdapter?: DnsAndTlsAdapter;
    sharedDispatcher?: Dispatcher;
    aiDisambiguateWebsite?: QualificationAiHandlers['aiDisambiguateWebsite'];
    aiExtractSnippetEmails?: QualificationAiHandlers['aiExtractSnippetEmails'];
  },
  options: {
    qualifiedGoal: number;
    maxBatchSize?: number;
    existingCoverage?: Record<string, SourceCoverageStats>;
    enableCandidateProbe?: boolean;
    enableCtLookup?: boolean;
    enableWebSearch?: boolean;
  },
  signal: AbortSignal,
): Promise<CampaignQualificationSummary> {
  const bundleRepo = new ResearchBundleRepository(db);
  const limit = Math.max(
    1,
    Math.min(SAFE_MAX_QUALIFY_LIMIT, options.maxBatchSize ?? SAFE_MAX_QUALIFY_LIMIT),
  );

  const pendingRows = db
    .prepare<[string, number], { business_id: string }>(
      `SELECT cb.business_id
       FROM campaign_business cb
       JOIN business b ON b.id = cb.business_id
       WHERE cb.campaign_id = ? AND cb.stage = 'discovered' AND b.merged_into_id IS NULL
       ORDER BY cb.added_at ASC
       LIMIT ?`,
    )
    .all(deps.campaign.id, limit);

  const initialSummary = evaluateQualifiedMatchesForCampaign(
    db,
    deps.campaign,
    options.existingCoverage ?? {},
  );
  let qualifiedMatchedCount = initialSummary.qualifiedMatchedCount;
  let processedCount = 0;

  const repos = {
    intelRepo: new IntelQueryRepository(db),
    factRepo: new FactRepository(db),
    oppRepo: new OpportunityRepository(db),
    contactRepo: new ContactPointRepository(db),
    scoreRepo: new ScoreRepository(db),
  };

  for (const row of pendingRows) {
    if (signal.aborted) {
      break;
    }
    if (qualifiedMatchedCount >= options.qualifiedGoal) {
      break;
    }

    if (deps.memoryGuard) {
      while (deps.memoryGuard.sample().paused) {
        if (signal.aborted) {
          return processedCount === 0
            ? initialSummary
            : evaluateQualifiedMatchesForCampaign(
                db,
                deps.campaign,
                initialSummary.sourceCoverage,
              );
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    bundleRepo.updateCampaignBusinessStage(deps.campaign.id, row.business_id, 'researching');
    const isVitest = process.env.VITEST === 'true';
    const aiDisambiguateWebsite =
      deps.aiDisambiguateWebsite ??
      (!isVitest ? workerQualificationAiHandlers.aiDisambiguateWebsite : undefined);
    const aiExtractSnippetEmails =
      deps.aiExtractSnippetEmails ??
      (!isVitest ? workerQualificationAiHandlers.aiExtractSnippetEmails : undefined);
    await researchBusinessWebPresence(db, row.business_id, {
      denylist: deps.denylistDomains,
      governor: deps.governor,
      dnsTlsAdapter: deps.dnsTlsAdapter,
      sharedDispatcher: deps.sharedDispatcher,
      signal,
      enableCandidateProbe: options.enableCandidateProbe ?? !isVitest,
      enableCtLookup: options.enableCtLookup ?? !isVitest,
      enableWebSearch: options.enableWebSearch ?? !isVitest,
      aiDisambiguateWebsite,
      aiExtractSnippetEmails,
    });
    bundleRepo.updateCampaignBusinessStage(deps.campaign.id, row.business_id, 'researched');

    await executeOpportunityMatchJob(
      db,
      {
        categories: deps.categories,
        memoryGuard: deps.memoryGuard,
      },
      {
        campaignId: deps.campaign.id,
        businessId: row.business_id,
      },
      signal,
    );

    await executeScoringRunJob(
      db,
      {
        categories: deps.categories,
        memoryGuard: deps.memoryGuard,
      },
      {
        campaignId: deps.campaign.id,
        businessId: row.business_id,
      },
      signal,
    );

    processedCount += 1;
    if (isBusinessQualifiedForCampaign(db, deps.campaign, row.business_id, repos)) {
      qualifiedMatchedCount += 1;
    }
  }

  if (processedCount === 0) {
    return initialSummary;
  }

  return evaluateQualifiedMatchesForCampaign(
    db,
    deps.campaign,
    initialSummary.sourceCoverage,
  );
}
