import type { Dispatcher } from 'undici';
import type { Logger } from 'pino';
import { isContactSendable } from '../core/contacts/verify-rules';
import { nowIsoUtc } from '../core/ids';
import { selectNextMarketRotationQueue } from '../core/markets/rotation';
import {
  evaluateFullOutreachCountryCompliance,
  matchSuppression,
} from '../core/outreach';
import type { SqliteDatabase } from '../db/client';
import { BusinessRepository } from '../db/repo/business-repo';
import { CampaignRepository } from '../db/repo/campaign-repo';
import { ContactPointRepository } from '../db/repo/contact-repo';
import { DailyRunRepository } from '../db/repo/daily-run-repo';
import { DiscoveryRepository } from '../db/repo/discovery-repo';
import { MarketRepository } from '../db/repo/market-repo';
import { PlaybookRepository } from '../db/repo/playbook-repo';
import { ScheduledSendRepository } from '../db/repo/scheduled-send-repo';
import { ServiceRepository } from '../db/repo/service-repo';
import { SettingRepository } from '../db/repo/setting-repo';
import { SuppressionRepository } from '../db/repo/suppression-repo';
import { WebsiteRepository } from '../db/repo/website-repo';
import type { CategoryDefinition } from '../shared/schemas';
import type { GlobalRateGovernor } from './governor';
import { executeDiscoveryJob } from './jobs/discovery-job';
import {
  executeOpportunityMatchJob,
  executeScoringRunJob,
} from './jobs/opportunity-scoring-job';
import { executeCampaignWebsiteResearchJob } from './jobs/website-research-job';
import type { MemoryGuard } from './memory-guard';
import type { DnsAndTlsAdapter } from './webintel/dns-tls';

export interface DailyLeadDropPayload {
  dailyRunId: string;
  onBatteryPower: boolean;
}

export interface DailyLeadDropExecutionResult {
  dailyRunId: string;
  readyForDrafting: boolean;
  eligibleBusinessIds: string[];
  pausedForMemory: boolean;
  status: string;
}

const HEAVY_EXTRACT_MIN_FREE_MB = 3072;

export function buildDailyCellCampaignName(
  countryCode: string,
  city: string,
  categoryCode: string,
): string {
  return `Daily Lead Drop: ${countryCode.toUpperCase()} / ${city.trim()} / ${categoryCode.toLowerCase()}`;
}

export async function executeDailyLeadDropCycle(
  ctx: {
    db: SqliteDatabase;
    governor: GlobalRateGovernor;
    memoryGuard: MemoryGuard;
    categories: readonly CategoryDefinition[];
    denylistDomains: ReadonlySet<string>;
    logger?: Logger;
    dnsTlsAdapter?: DnsAndTlsAdapter;
    sharedDispatcher?: Dispatcher;
    onProgress?: (event: {
      dailyRunId: string;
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
      marketsProcessedCount: number;
      message?: string;
    }) => void;
  },
  payload: DailyLeadDropPayload,
  signal: AbortSignal,
): Promise<DailyLeadDropExecutionResult> {
  const dailyRepo = new DailyRunRepository(ctx.db);
  const marketRepo = new MarketRepository(ctx.db);
  const playbookRepo = new PlaybookRepository(ctx.db);
  const settingRepo = new SettingRepository(ctx.db);
  const serviceRepo = new ServiceRepository(ctx.db);
  const campaignRepo = new CampaignRepository(ctx.db);
  const discoveryRepo = new DiscoveryRepository(ctx.db);
  const businessRepo = new BusinessRepository(ctx.db);
  const contactRepo = new ContactPointRepository(ctx.db);
  const websiteRepo = new WebsiteRepository(ctx.db);
  const suppressionRepo = new SuppressionRepository(ctx.db);
  const scheduledRepo = new ScheduledSendRepository(ctx.db);

  let run = dailyRepo.getRunById(payload.dailyRunId);
  if (!run) {
    throw new Error(`Daily run not found: ${payload.dailyRunId}`);
  }
  if (run.status === 'completed') {
    return {
      dailyRunId: run.id,
      readyForDrafting: false,
      eligibleBusinessIds: [],
      pausedForMemory: false,
      status: run.status,
    };
  }

  const config = settingRepo.getDailyLeadDropConfig();
  const compliancePolicy = settingRepo.getCountryCompliancePolicy();
  const outreachLimits = settingRepo.getOutreachLimitsConfig();
  const allServices = serviceRepo.list();
  const activeServiceCodes = allServices
    .filter((s) => s.active)
    .map((s) => s.code);
  const loadedPlaybooks = playbookRepo.list(ctx.categories, allServices);

  const emitProgress = (message?: string) => {
    const latest = dailyRepo.getRunById(run!.id);
    if (!latest) return;
    run = latest;
    ctx.onProgress?.({
      dailyRunId: latest.id,
      status: latest.status,
      freshDiscoveredCount: latest.freshDiscoveredCount,
      freshQualifiedCount: latest.freshQualifiedCount,
      duplicatesSkippedCount: latest.duplicatesSkippedCount,
      marketsProcessedCount: latest.marketsProcessedCount,
      message,
    });
  };

  run = dailyRepo.updateRunPatch(run.id, {
    status: 'running',
    errorMessage: null,
  });
  emitProgress('Starting Daily Lead Drop cycle');

  // Pre-flight memory guard check
  const initialMem = ctx.memoryGuard.sample();
  if (initialMem.paused) {
    run = dailyRepo.updateRunPatch(run.id, {
      status: 'paused_resource',
      quotaOrPowerNotice: initialMem.reason,
    });
    emitProgress(initialMem.reason);
    return {
      dailyRunId: run.id,
      readyForDrafting: false,
      eligibleBusinessIds: [],
      pausedForMemory: true,
      status: run.status,
    };
  }

  // Decision 6 Option B: Light Overpass + HTTP checks allowed on battery; heavy Parquet requires AC + >= 3 GB RAM
  const allowBulkParquet =
    !payload.onBatteryPower && initialMem.freeSystemMB >= HEAVY_EXTRACT_MIN_FREE_MB;
  let powerOrQuotaNotice: string | null = null;
  if (payload.onBatteryPower) {
    powerOrQuotaNotice =
      'Running on battery: lightweight Overpass discovery and HTTP checks enabled; bulk Parquet queries paused until AC power.';
  } else if (initialMem.freeSystemMB < HEAVY_EXTRACT_MIN_FREE_MB) {
    powerOrQuotaNotice = `Free RAM (${initialMem.freeSystemMB} MB) below 3072 MB: lightweight Overpass discovery enabled; bulk Parquet queries skipped.`;
  }
  if (powerOrQuotaNotice) {
    run = dailyRepo.updateRunPatch(run.id, { quotaOrPowerNotice: powerOrQuotaNotice });
  }

  if (activeServiceCodes.length === 0) {
    run = dailyRepo.updateRunPatch(run.id, {
      status: 'partial',
      errorMessage: 'No active services configured in Services Catalog; cannot qualify leads.',
      finishedAt: nowIsoUtc(),
    });
    emitProgress(run.errorMessage ?? undefined);
    return {
      dailyRunId: run.id,
      readyForDrafting: false,
      eligibleBusinessIds: [],
      pausedForMemory: false,
      status: run.status,
    };
  }

  const allCells = marketRepo.listCells();
  const rotationState = marketRepo.getRotationState();
  const alreadyAttempted = dailyRepo.getAttemptedCellIdsForRun(run.id);

  const rotationPlan = selectNextMarketRotationQueue(allCells, rotationState, {
    categories: ctx.categories,
    compliancePolicy,
    alreadyAttemptedCellIds: alreadyAttempted,
  });

  for (const skipped of rotationPlan.skipped) {
    if (skipped.skipReason === 'already_processed_in_cycle') {
      continue;
    }
    dailyRepo.recordMarketLog({
      dailyRunId: run.id,
      marketCellId: skipped.cell.id,
      outcome: 'skipped',
      skipOrErrorReason: skipped.skipReason,
    });
    marketRepo.markCellOutcome(skipped.cell.id, 'skipped', skipped.skipReason);
  }

  if (rotationPlan.orderedQueue.length === 0) {
    const emptyNotice =
      allCells.length === 0
        ? 'No market cells configured in Settings. Add at least one country/city/category market cell.'
        : 'No eligible enabled market cells remain for this daily cycle.';
    run = dailyRepo.updateRunPatch(run.id, {
      status: 'partial',
      quotaOrPowerNotice: emptyNotice,
      finishedAt: nowIsoUtc(),
    });
    emitProgress(emptyNotice);
    return {
      dailyRunId: run.id,
      readyForDrafting: false,
      eligibleBusinessIds: [],
      pausedForMemory: false,
      status: run.status,
    };
  }

  const targetFreshQualified = config.dailyQualifiedTarget;
  const maxQueueSortOrder = allCells.reduce((m, c) => Math.max(m, c.sortOrder), 0);

  for (const cell of rotationPlan.orderedQueue) {
    if (signal.aborted) {
      dailyRepo.updateRunPatch(run.id, {
        status: 'paused_resource',
        quotaOrPowerNotice: 'Worker shutting down cleanly; cycle will resume on next run.',
      });
      return {
        dailyRunId: run.id,
        readyForDrafting: false,
        eligibleBusinessIds: [],
        pausedForMemory: true,
        status: 'paused_resource',
      };
    }

    const latestRun = dailyRepo.getRunById(run.id)!;
    if (latestRun.freshQualifiedCount >= targetFreshQualified) {
      break;
    }

    const memSample = ctx.memoryGuard.sample();
    if (memSample.paused) {
      run = dailyRepo.updateRunPatch(run.id, {
        status: 'paused_resource',
        quotaOrPowerNotice: memSample.reason,
      });
      emitProgress(memSample.reason);
      return {
        dailyRunId: run.id,
        readyForDrafting: false,
        eligibleBusinessIds: [],
        pausedForMemory: true,
        status: run.status,
      };
    }

    const cellStartedAt = nowIsoUtc();
    const campaignName = buildDailyCellCampaignName(
      cell.countryCode,
      cell.city,
      cell.categoryCode,
    );
    const existingCampaign = campaignRepo
      .list()
      .find((c) => c.name === campaignName);

    const remainingNeeded = Math.max(5, targetFreshQualified - latestRun.freshQualifiedCount);
    const perCellTargetCount = Math.min(80, Math.max(30, remainingNeeded * 2));

    const campaign =
      existingCampaign ??
      campaignRepo.create(
        {
          name: campaignName,
          config: {
            locations: [
              {
                country: cell.countryCode,
                state: cell.state ?? '',
                city: cell.city,
              },
            ],
            categoryCodes: [cell.categoryCode],
            serviceCodes: activeServiceCodes,
            targetCount: perCellTargetCount,
            websiteFilter: 'all',
            minScore: 0,
            contactRequirement: 'any',
          },
        },
        ctx.categories,
        loadedPlaybooks,
        allServices,
      );

    try {
      const discoveryRun = discoveryRepo.createRun(campaign.id, null);
      const discoveryResult = await executeDiscoveryJob(
        {
          db: ctx.db,
          governor: ctx.governor,
          categories: ctx.categories,
          denylistDomains: ctx.denylistDomains,
          logger: ctx.logger,
        },
        {
          campaignId: campaign.id,
          runId: discoveryRun.id,
          allowBulkParquet,
        },
        signal,
      );

      if (signal.aborted) {
        dailyRepo.updateRunPatch(run.id, { status: 'paused_resource' });
        return {
          dailyRunId: run.id,
          readyForDrafting: false,
          eligibleBusinessIds: [],
          pausedForMemory: true,
          status: 'paused_resource',
        };
      }

      if (discoveryResult.counters.retrieved === 0) {
        const noDataReason =
          discoveryResult.checkpoint.osmStatus === 'skipped_no_email'
            ? 'overpass_skipped_no_contact_email_and_no_local_extract'
            : 'unsupported_or_empty_source_coverage';
        dailyRepo.recordMarketLog({
          dailyRunId: run.id,
          marketCellId: cell.id,
          campaignId: campaign.id,
          outcome: 'skipped',
          skipOrErrorReason: noDataReason,
          rawFound: 0,
          freshAdded: 0,
          duplicatesSkipped: 0,
          qualifiedCount: 0,
          startedAt: cellStartedAt,
          finishedAt: nowIsoUtc(),
        });
        marketRepo.markCellOutcome(cell.id, 'skipped', noDataReason);
        marketRepo.advanceRotationCursor(cell, cell.sortOrder >= maxQueueSortOrder);
        emitProgress(`Skipped ${cell.city} (${cell.countryCode}): ${noDataReason}`);
        continue;
      }

      const researchResult = await executeCampaignWebsiteResearchJob(
        ctx.db,
        {
          denylist: ctx.denylistDomains,
          governor: ctx.governor,
          memoryGuard: ctx.memoryGuard,
          dnsTlsAdapter: ctx.dnsTlsAdapter,
          sharedDispatcher: ctx.sharedDispatcher,
        },
        {
          campaignId: campaign.id,
          recheckStaleOnly: false,
          enableCandidateProbe: false,
          enableCtLookup: false,
          limit: perCellTargetCount,
        },
        signal,
      );

      await executeOpportunityMatchJob(
        ctx.db,
        {
          categories: ctx.categories,
          memoryGuard: ctx.memoryGuard,
        },
        { campaignId: campaign.id, limit: perCellTargetCount },
        signal,
      );

      await executeScoringRunJob(
        ctx.db,
        {
          categories: ctx.categories,
          memoryGuard: ctx.memoryGuard,
        },
        { campaignId: campaign.id, limit: perCellTargetCount },
        signal,
      );

      // Evaluate strict first-ever-discovery freshness (Decision 7) & qualification
      const linkedRows = ctx.db
        .prepare<[string], { business_id: string }>(
          'SELECT DISTINCT business_id FROM campaign_business WHERE campaign_id = ?',
        )
        .all(campaign.id);

      const suppressions = suppressionRepo.listAll();
      let cellFreshAdded = 0;
      let cellDuplicatesSkipped = 0;
      let cellQualified = 0;
      let cellVerifiedContacts = 0;
      const runStartedMs = Date.parse(latestRun.startedAt);

      for (const linkRow of linkedRows) {
        const rawBiz = businessRepo.getById(linkRow.business_id);
        if (!rawBiz) continue;
        const canonicalId = rawBiz.mergedIntoId ?? rawBiz.id;
        const canonical = canonicalId === rawBiz.id ? rawBiz : businessRepo.getById(canonicalId);
        if (!canonical || canonical.mergedIntoId) continue;

        const createdMs = Date.parse(canonical.createdAt);
        const priorLeadRow = ctx.db
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM daily_run_lead WHERE business_id = ? AND daily_run_id != ? LIMIT 1',
          )
          .get(canonical.id, run.id);

        const isStrictlyFresh =
          Number.isFinite(createdMs) &&
          Number.isFinite(runStartedMs) &&
          createdMs >= runStartedMs &&
          !priorLeadRow;

        if (!isStrictlyFresh) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: false,
            qualificationStatus: 'duplicate_skipped',
          });
          cellDuplicatesSkipped += 1;
          continue;
        }

        cellFreshAdded += 1;

        if (canonical.doNotContact) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: 'do_not_contact',
          });
          continue;
        }

        const contacts = contactRepo.listByBusiness(canonical.id);
        const emailContacts = contacts.filter((c) => c.type === 'email');
        const primaryEmail = emailContacts[0] ?? null;
        const anySocialEmail = emailContacts.length === 0 ? contacts.find((c) => c.type === 'social') : null;

        const suppressionMatch = matchSuppression(
          {
            email: primaryEmail?.value ?? canonical.emailRaw,
            domain: canonical.registrableDomain,
            phone: canonical.primaryPhoneE164,
            businessDoNotContact: canonical.doNotContact,
          },
          suppressions,
        );
        if (suppressionMatch.suppressed) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: 'suppressed_contact',
          });
          continue;
        }

        if (!primaryEmail) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: anySocialEmail ? 'personal_social_email' : 'no_email_contact',
          });
          continue;
        }

        if (!isContactSendable(primaryEmail.verificationLevel, Boolean(primaryEmail.sourceEvidenceId))) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: 'unverified_email_contact',
          });
          continue;
        }
        cellVerifiedContacts += 1;

        const websites = websiteRepo.listByBusiness(canonical.id);
        const primaryWebsite = websites[0] ?? null;
        const oppCountRow = ctx.db
          .prepare<[string], { cnt: number }>(
            "SELECT COUNT(*) as cnt FROM opportunity WHERE business_id = ? AND status = 'active'",
          )
          .get(canonical.id);
        const hasActiveOpp = (oppCountRow?.cnt ?? 0) > 0;
        const hasCountryException = Boolean(scheduledRepo.getCountryLeadException(canonical.id));

        const compliance = evaluateFullOutreachCountryCompliance({
          countryCode: canonical.countryCode,
          policy: compliancePolicy,
          allowedCountries: outreachLimits.allowedCountries,
          entityLegalKind: canonical.entityLegalKind ?? 'unknown',
          entityLegalVerifiedByHuman: Boolean(canonical.entityLegalVerifiedByHuman),
          websiteClassification: primaryWebsite?.classification ?? null,
          contactType: primaryEmail.type,
          contactEmail: primaryEmail.value,
          contactVerificationLevel: primaryEmail.verificationLevel,
          contactHasPublishedEvidence: Boolean(primaryEmail.sourceEvidenceId),
          hasActiveServiceOpportunity: hasActiveOpp,
          hasManualCountryException: hasCountryException,
        });

        if (compliance.blockedPersonalSocialEmail) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: 'personal_social_email',
          });
          continue;
        }

        if (compliance.tier === 'excluded' || compliance.tier === 'unknown') {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: `country_${compliance.tier}`,
          });
          continue;
        }

        if (!hasActiveOpp) {
          dailyRepo.recordLeadOutcome({
            dailyRunId: run.id,
            businessId: canonical.id,
            marketCellId: cell.id,
            isFresh: true,
            qualificationStatus: 'rejected',
            rejectionReason: 'no_matched_opportunity',
          });
          continue;
        }

        dailyRepo.recordLeadOutcome({
          dailyRunId: run.id,
          businessId: canonical.id,
          marketCellId: cell.id,
          isFresh: true,
          qualificationStatus: 'qualified',
        });
        cellQualified += 1;
      }

      dailyRepo.recordMarketLog({
        dailyRunId: run.id,
        marketCellId: cell.id,
        campaignId: campaign.id,
        outcome: 'processed',
        rawFound: discoveryResult.counters.retrieved,
        freshAdded: cellFreshAdded,
        duplicatesSkipped: cellDuplicatesSkipped,
        qualifiedCount: cellQualified,
        startedAt: cellStartedAt,
        finishedAt: nowIsoUtc(),
      });
      const currentSnapshot = dailyRepo.getRunById(run.id);
      dailyRepo.updateRunPatch(run.id, {
        websiteResearchedCount: (currentSnapshot?.websiteResearchedCount ?? 0) + researchResult.processed,
        contactsVerifiedCount: (currentSnapshot?.contactsVerifiedCount ?? 0) + cellVerifiedContacts,
      });
      marketRepo.markCellOutcome(cell.id, 'completed', null);
      marketRepo.advanceRotationCursor(cell, cell.sortOrder >= maxQueueSortOrder);
      emitProgress(`Processed ${cell.city} (${cell.countryCode}): +${cellQualified} fresh qualified`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.logger?.warn({ err, cellId: cell.id }, 'Daily Lead Drop market cell failed');
      dailyRepo.recordMarketLog({
        dailyRunId: run.id,
        marketCellId: cell.id,
        campaignId: campaign.id,
        outcome: 'failed',
        skipOrErrorReason: msg,
        startedAt: cellStartedAt,
        finishedAt: nowIsoUtc(),
      });
      marketRepo.markCellOutcome(cell.id, 'failed', msg);
      marketRepo.advanceRotationCursor(cell, cell.sortOrder >= maxQueueSortOrder);
      emitProgress(`Cell ${cell.city} failed: ${msg}`);
    }
  }

  const finalRun = dailyRepo.getRunById(run.id)!;
  const eligibleBusinessIds = dailyRepo.listTopDraftEligibleFreshBusinessIds(
    finalRun.id,
    config.dailyDraftTarget,
  );

  if (eligibleBusinessIds.length > 0) {
    dailyRepo.updateRunPatch(finalRun.id, { status: 'awaiting_drafts' });
    emitProgress(`Prepared ${eligibleBusinessIds.length} fresh prospect(s) for draft generation.`);
    return {
      dailyRunId: finalRun.id,
      readyForDrafting: true,
      eligibleBusinessIds,
      pausedForMemory: false,
      status: 'awaiting_drafts',
    };
  }

  const targetMet = finalRun.freshQualifiedCount >= targetFreshQualified;
  const partialReason =
    finalRun.freshQualifiedCount === 0
      ? finalRun.quotaOrPowerNotice ??
        'No fresh qualified prospects met eligibility checks in enabled markets today.'
      : finalRun.quotaOrPowerNotice;
  dailyRepo.updateRunPatch(finalRun.id, {
    status: targetMet ? 'completed' : 'partial',
    quotaOrPowerNotice: partialReason,
    finishedAt: nowIsoUtc(),
  });
  emitProgress(partialReason ?? 'Daily Lead Drop cycle finished.');
  return {
    dailyRunId: finalRun.id,
    readyForDrafting: false,
    eligibleBusinessIds: [],
    pausedForMemory: false,
    status: targetMet ? 'completed' : 'partial',
  };
}
