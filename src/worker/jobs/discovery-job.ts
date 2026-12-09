import type { Logger } from 'pino';
import type { Dispatcher } from 'undici';
import {
  buildDefaultPlaybookForCustomCategory,
  buildFoursquareParquetSql,
  buildNominatimSearchParams,
  buildOverpassQuery,
  buildOvertureParquetSql,
  buildWikidataBboxSparqlQuery,
  filterCandidatesByBbox,
  mapFoursquareRowToCandidate,
  mapOvertureRowToCandidate,
  normalizeAreaQueryKey,
  parseNominatimResponse,
  parseOverpassResponse,
  parseWikidataSparqlResponse,
  resolveCategoryForNichePhrase,
  resolveHardwareThrottleProfile,
  type AreaResolution,
  type DiscoveryRawCandidate,
} from '../../core';
import { validateCampaignMvpBounds } from '../../core/campaigns/campaign-rules';
import type { SqliteDatabase } from '../../db/client';
import { inspectParquetSchema, queryLocalParquet } from '../../db/duckdb';
import { AreaCacheRepository } from '../../db/repo/area-cache-repo';
import { BusinessRepository } from '../../db/repo/business-repo';
import { CampaignRepository } from '../../db/repo/campaign-repo';
import { CategoryRepository, type ExtendedCategoryRecord } from '../../db/repo/category-repo';
import {
  DiscoveryRepository,
  type DiscoveryCheckpoint,
  type DiscoveryCounters,
  type DiscoveryRunRecord,
  type SourceCoverageStats,
} from '../../db/repo/discovery-repo';
import { ExtractRepository } from '../../db/repo/extract-repo';
import { PlaybookRepository } from '../../db/repo/playbook-repo';
import { QuotaRepository } from '../../db/repo/quota-repo';
import type { CategoryDefinition } from '../../shared/schemas';
import type { GlobalRateGovernor } from '../governor';
import type { MemoryGuard } from '../memory-guard';
import type { DnsAndTlsAdapter } from '../webintel/dns-tls';
import {
  evaluateQualifiedMatchesForCampaign,
  qualifyPendingCampaignBusinesses,
  syncCampaignSourceCoverageRetrieved,
} from './discovery-qualifier';

export interface DiscoveryJobPayload {
  campaignId: string;
  runId: string;
  allowBulkParquet?: boolean;
}

export interface DiscoveryExecutionContext {
  db: SqliteDatabase;
  governor: GlobalRateGovernor;
  categories: readonly CategoryDefinition[];
  denylistDomains: ReadonlySet<string>;
  logger?: Logger;
  memoryGuard?: MemoryGuard;
  dnsTlsAdapter?: DnsAndTlsAdapter;
  sharedDispatcher?: Dispatcher;
  onProgress?: (run: DiscoveryRunRecord) => void;
}

const BATCH_SIZE = 25;

function validateMvpBounds(
  campaignName: string,
  locations: ReadonlyArray<{ country: string; state: string; city: string }>,
  categoryCodes: readonly string[],
  targetCount: number,
  businessName?: string,
): void {
  const errors = validateCampaignMvpBounds(campaignName, {
    locations: [...locations],
    categoryCodes: [...categoryCodes],
    targetCount,
    businessName,
  });
  if (errors.length > 0) {
    throw new Error(errors[0]!);
  }
}

async function resolveTargetArea(
  location: { country: string; state: string; city: string },
  areaCacheRepo: AreaCacheRepository,
  governor: GlobalRateGovernor,
  signal: AbortSignal,
): Promise<{ area: AreaResolution; fromCache: boolean }> {
  const queryKey = normalizeAreaQueryKey(location);
  const cached = areaCacheRepo.getByQueryKey(queryKey);
  if (cached) {
    return { area: cached, fromCache: true };
  }

  const params = buildNominatimSearchParams(location);
  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const rawJson = await governor.requestJson<unknown>({
    service: 'nominatim',
    url,
    signal,
    requireContactEmail: true,
  });

  const parsed = parseNominatimResponse(rawJson, queryKey);
  if (parsed.matches.length === 0) {
    throw new Error(
      `Nominatim found no matching area for "${location.city}, ${location.country}". Resolve or enter a bounding box in Area Lookup.`,
    );
  }
  if (parsed.ambiguous) {
    const stateNeedle = location.state.trim().toLowerCase();
    const countryNeedle = location.country.trim().toUpperCase();
    const sameStateRelations = stateNeedle
      ? parsed.matches.filter(
          (m) =>
            m.osmRelationId !== null &&
            (!countryNeedle || m.countryCode === countryNeedle) &&
            m.displayName.toLowerCase().includes(stateNeedle),
        )
      : [];
    if (sameStateRelations.length >= 1) {
      const chosen = sameStateRelations[0]!;
      const resolved = areaCacheRepo.saveArea(chosen);
      return { area: resolved, fromCache: false };
    }
    throw new Error(
      `Nominatim returned multiple ambiguous matches for "${location.city}, ${location.country}". Confirm the exact area in Area Lookup first.`,
    );
  }

  const resolved = areaCacheRepo.saveArea(parsed.matches[0]!);
  return { area: resolved, fromCache: false };
}

function buildEffectiveCategoryMap(
  db: SqliteDatabase,
  fallbackCategories: readonly CategoryDefinition[],
  neededCodes: readonly string[],
): {
  categoryList: CategoryDefinition[];
  extendedByCode: Map<string, ExtendedCategoryRecord>;
} {
  const categoryRepo = new CategoryRepository(db);
  let dbCategories: ExtendedCategoryRecord[] = [];
  try {
    dbCategories = categoryRepo.listAll();
  } catch {
    dbCategories = [];
  }

  const extendedByCode = new Map<string, ExtendedCategoryRecord>();
  for (const cat of dbCategories) {
    extendedByCode.set(cat.code, cat);
  }

  for (const cat of fallbackCategories) {
    if (!extendedByCode.has(cat.code)) {
      const resolved = resolveCategoryForNichePhrase(cat.name);
      extendedByCode.set(cat.code, {
        ...cat,
        source: 'built_in',
        overtureTerms: resolved.overtureTerms,
        fsqTerms: resolved.fsqTerms,
        wikidataTerms: resolved.wikidataTerms,
      });
    }
  }

  for (const code of neededCodes) {
    if (!extendedByCode.has(code)) {
      const resolved = resolveCategoryForNichePhrase(code.replace(/-/g, ' '));
      extendedByCode.set(code, {
        code,
        name: resolved.name,
        description: resolved.description,
        active: true,
        osmTags: resolved.osmTags,
        source: 'custom',
        overtureTerms: resolved.overtureTerms,
        fsqTerms: resolved.fsqTerms,
        wikidataTerms: resolved.wikidataTerms,
      });
    }
  }

  const categoryList: CategoryDefinition[] = Array.from(extendedByCode.values()).map((cat) => ({
    code: cat.code,
    name: cat.name,
    description: cat.description,
    active: cat.active,
    osmTags: cat.osmTags,
  }));

  // Guarantee every needed category has a playbook stored so scoring/matching never fails
  const playbookRepo = new PlaybookRepository(db);
  const missingPlaybooks = categoryList
    .filter((c) => neededCodes.includes(c.code))
    .map((c) => buildDefaultPlaybookForCustomCategory({ categoryCode: c.code, categoryName: c.name }));
  if (missingPlaybooks.length > 0) {
    try {
      playbookRepo.seedDefaultsIfMissing(missingPlaybooks);
    } catch {
      // Ignore if playbook table already has entries
    }
  }

  return { categoryList, extendedByCode };
}

async function ingestInBatches(
  businessRepo: BusinessRepository,
  discoveryRepo: DiscoveryRepository,
  run: DiscoveryRunRecord,
  candidates: readonly DiscoveryRawCandidate[],
  options: {
    campaignId: string;
    denylistDomains: ReadonlySet<string>;
    countryCode: string | null;
    maxRemaining: number;
    onProgress?: (r: DiscoveryRunRecord) => void;
    afterBatch?: (currentRun: DiscoveryRunRecord) => Promise<{
      run: DiscoveryRunRecord;
      targetReached: boolean;
    }>;
  },
  signal: AbortSignal,
): Promise<{ run: DiscoveryRunRecord; stopRequested: boolean; targetReached: boolean }> {
  let currentRun = run;
  const bounded = candidates.slice(0, Math.max(0, options.maxRemaining));

  for (let i = 0; i < bounded.length; i += BATCH_SIZE) {
    const latest = discoveryRepo.getLatestRunForCampaign(options.campaignId);
    if (signal.aborted || latest?.state === 'paused' || latest?.state === 'cancelled') {
      return { run: latest ?? currentRun, stopRequested: true, targetReached: false };
    }

    const slice = bounded.slice(i, i + BATCH_SIZE);
    const stats = businessRepo.ingestCandidatesBatch(slice, {
      campaignId: options.campaignId,
      denylistDomains: options.denylistDomains,
      fallbackCountryCode: options.countryCode,
    });

    const nextCounters: DiscoveryCounters = {
      ...currentRun.counters,
      retrieved: currentRun.counters.retrieved + stats.retrieved,
      created: currentRun.counters.created + stats.created,
      duplicates: currentRun.counters.duplicates + stats.duplicatesLinked,
      mergeReviews: currentRun.counters.mergeReviews + stats.mergeReviewQueued,
      skipped: currentRun.counters.skipped + stats.skipped,
    };

    currentRun = discoveryRepo.updateRun(currentRun.id, { counters: nextCounters });
    options.onProgress?.(currentRun);

    if (options.afterBatch) {
      const qualifiedRes = await options.afterBatch(currentRun);
      currentRun = qualifiedRes.run;
      if (qualifiedRes.targetReached) {
        return { run: currentRun, stopRequested: false, targetReached: true };
      }
    }
  }

  return { run: currentRun, stopRequested: false, targetReached: false };
}

function getSourceEnabledMap(db: SqliteDatabase): Map<string, boolean> {
  const map = new Map<string, boolean>();
  try {
    const healthRows = new CategoryRepository(db).listSourceHealth();
    for (const row of healthRows) {
      map.set(row.sourceCode, row.enabled);
    }
  } catch {
    // Fallback if source_health unavailable
  }
  return map;
}

function tryRecordSourceCheck(
  db: SqliteDatabase,
  sourceCode: string,
  status: 'healthy' | 'degraded' | 'unavailable' | 'needs_setup' | 'disabled' | 'unknown',
  errorMessage?: string | null,
): void {
  try {
    new CategoryRepository(db).recordSourceCheck(sourceCode, { status, errorMessage });
  } catch {
    // Ignore non-fatal health telemetry failure
  }
}

export async function executeDiscoveryJob(
  ctx: DiscoveryExecutionContext,
  payload: DiscoveryJobPayload,
  signal: AbortSignal,
): Promise<DiscoveryRunRecord> {
  const campaignRepo = new CampaignRepository(ctx.db);
  const discoveryRepo = new DiscoveryRepository(ctx.db);
  const areaCacheRepo = new AreaCacheRepository(ctx.db);
  const extractRepo = new ExtractRepository(ctx.db);
  const businessRepo = new BusinessRepository(ctx.db);
  const quotaRepo = new QuotaRepository(ctx.db);

  const campaign = campaignRepo.getById(payload.campaignId);
  if (!campaign) {
    throw new Error(`Campaign "${payload.campaignId}" not found`);
  }

  let run = discoveryRepo.getLatestRunForCampaign(campaign.id);
  if (!run || run.id !== payload.runId) {
    throw new Error(`Discovery run "${payload.runId}" not found`);
  }

  if (run.state === 'paused' || run.state === 'cancelled') {
    return run;
  }

  const isFullPipeline = campaign.pipelineMode === 'full_pipeline';
  const qualifiedGoal = campaign.goalQualifiedCount ?? campaign.config.targetCount;
  const maxRawSafetyLimit = isFullPipeline
    ? Math.min(1500, Math.max(qualifiedGoal * 10, 80))
    : campaign.config.targetCount;

  const { categoryList, extendedByCode } = buildEffectiveCategoryMap(
    ctx.db,
    ctx.categories,
    campaign.config.categoryCodes,
  );
  const sourceEnabled = getSourceEnabledMap(ctx.db);

  const customOvertureTerms: Record<string, readonly string[]> = {};
  const customFsqTerms: Record<string, readonly string[]> = {};
  for (const code of campaign.config.categoryCodes) {
    const ext = extendedByCode.get(code);
    if (ext) {
      if (ext.overtureTerms.length > 0) {
        customOvertureTerms[code] = ext.overtureTerms;
      }
      if (ext.fsqTerms.length > 0) {
        customFsqTerms[code] = ext.fsqTerms;
      }
    }
  }

  const updateStage = (
    patch: Partial<{
      state: DiscoveryRunRecord['state'];
      currentStage: DiscoveryCheckpoint['stage'];
      checkpoint: DiscoveryCheckpoint;
      counters: DiscoveryCounters;
      qualifiedMatchedCount: number;
      rawCheckedCount: number;
      sourceCoverage: Record<string, SourceCoverageStats>;
      lastError: string | null;
    }>,
  ) => {
    run = discoveryRepo.updateRun(run!.id, patch);
    ctx.onProgress?.(run);
    return run;
  };

  const runBatchQualification = async (
    currentRun: DiscoveryRunRecord,
  ): Promise<{ run: DiscoveryRunRecord; targetReached: boolean }> => {
    if (!isFullPipeline) {
      return {
        run: currentRun,
        targetReached: currentRun.counters.created >= campaign.config.targetCount,
      };
    }

    const prevStage = currentRun.currentStage;
    const summary = await qualifyPendingCampaignBusinesses(
      ctx.db,
      {
        campaign,
        categories: categoryList,
        denylistDomains: ctx.denylistDomains,
        governor: ctx.governor,
        memoryGuard: ctx.memoryGuard,
        dnsTlsAdapter: ctx.dnsTlsAdapter,
        sharedDispatcher: ctx.sharedDispatcher,
      },
      {
        qualifiedGoal,
        maxBatchSize: BATCH_SIZE + 5,
        existingCoverage: currentRun.sourceCoverage,
      },
      signal,
    );

    const updated = updateStage({
      currentStage: prevStage,
      qualifiedMatchedCount: summary.qualifiedMatchedCount,
      rawCheckedCount: summary.rawCheckedCount,
      sourceCoverage: summary.sourceCoverage,
    });

    return {
      run: updated,
      targetReached:
        updated.qualifiedMatchedCount >= qualifiedGoal ||
        updated.rawCheckedCount >= maxRawSafetyLimit,
    };
  };

  const remainingRawBudget = () => {
    if (isFullPipeline) {
      if (run!.qualifiedMatchedCount >= qualifiedGoal) {
        return 0;
      }
      return Math.max(0, maxRawSafetyLimit - run!.rawCheckedCount);
    }
    return Math.max(0, campaign.config.targetCount - run!.counters.created);
  };

  const canContinueDiscovery = () => remainingRawBudget() > 0;

  const markSourceCoverageStatus = (sourceCode: string, status: string) => {
    const nextCov = { ...run!.sourceCoverage };
    const prev = nextCov[sourceCode] ?? { retrieved: 0, qualified: 0, status };
    nextCov[sourceCode] = {
      retrieved: prev.retrieved,
      qualified: prev.qualified,
      status,
    };
    updateStage({ sourceCoverage: nextCov });
  };

  let anySourceSucceeded = false;
  let anySourceFailed = false;

  try {
    // Stage 1: Validate
    updateStage({ state: 'running', currentStage: 'validate', lastError: null });
    ctx.db.prepare("UPDATE campaign SET status = 'running' WHERE id = ?").run(campaign.id);
    validateMvpBounds(
      campaign.name,
      campaign.config.locations,
      campaign.config.categoryCodes,
      campaign.config.targetCount,
      campaign.config.businessName,
    );
    discoveryRepo.appendEvent(
      campaign.id,
      'info',
      'validate',
      isFullPipeline
        ? `Goal: find ${qualifiedGoal} qualified "${campaign.config.categoryCodes.join(', ')}" leads.`
        : `Validated campaign "${campaign.name}" (${campaign.config.categoryCodes.join(', ')})`,
    );

    const location = campaign.config.locations[0]!;
    const checkpoint: DiscoveryCheckpoint = structuredClone(run.checkpoint);
    checkpoint.wikidataDoneCategories ??= [];
    checkpoint.wikidataStatus ??= 'pending';

    // Stage 2: Area resolution
    checkpoint.stage = 'resolve_area';
    updateStage({ currentStage: 'resolve_area', checkpoint });
    const { area, fromCache } = await resolveTargetArea(
      location,
      areaCacheRepo,
      ctx.governor,
      signal,
    );
    discoveryRepo.appendEvent(
      campaign.id,
      'info',
      'resolve_area',
      `${fromCache ? 'Using cached' : 'Resolved'} area "${area.displayName}"`,
    );

    // Stage 3: Overture bulk Parquet query (local extracts only; paginated when full_pipeline)
    if (checkpoint.overtureStatus === 'pending' && canContinueDiscovery()) {
      checkpoint.stage = 'overture_query';
      updateStage({ currentStage: 'overture_query', checkpoint });

      const enabled = sourceEnabled.get('overture') ?? true;
      const overtureExtract =
        !enabled || payload.allowBulkParquet === false
          ? null
          : extractRepo.findReadyExtract('overture');
      if (!overtureExtract) {
        checkpoint.overtureStatus = 'skipped_no_extract';
        updateStage({ checkpoint });
        markSourceCoverageStatus('overture', enabled ? 'no_local_file' : 'disabled');
        if (enabled) {
          tryRecordSourceCheck(
            ctx.db,
            'overture',
            'needs_setup',
            'No local Overture Parquet extract registered',
          );
        }
        discoveryRepo.appendEvent(
          campaign.id,
          'info',
          'overture_query',
          !enabled
            ? 'Overture local source is disabled in Settings; skipping.'
            : payload.allowBulkParquet === false
              ? 'Skipped heavy Overture Parquet query (battery power or < 3 GB free RAM); continuing with lightweight Overpass.'
              : 'No local Overture Parquet extract cached; skipping Overture stage.',
        );
      } else {
        const throttleProfile = resolveHardwareThrottleProfile({
          freeSystemMB: ctx.memoryGuard?.sample().freeSystemMB ?? 4096,
          onBatteryPower: false,
        });
        const duckConfig = {
          memoryLimit: throttleProfile.duckdbMemoryLimit,
          threads: throttleProfile.duckdbThreads,
        };
        const cols = await inspectParquetSchema(overtureExtract.localPath, duckConfig);
        const colNames = new Set(cols.map((c) => c.columnName));
        const pageSize = isFullPipeline ? 50 : remainingRawBudget();

        while (canContinueDiscovery()) {
          const ovtSql = buildOvertureParquetSql(
            overtureExtract.localPath,
            {
              hasTaxonomy: colNames.has('taxonomy'),
              hasBasicCategory: colNames.has('basic_category'),
              hasLegacyCategories: colNames.has('categories'),
              hasEmails: colNames.has('emails'),
              hasSocials: colNames.has('socials'),
              hasOperatingStatus: colNames.has('operating_status'),
              hasSources: colNames.has('sources'),
              hasBbox: colNames.has('bbox'),
            },
            {
              bbox: area.bbox,
              categoryCodes: campaign.config.categoryCodes,
              customCategoryTerms: customOvertureTerms,
              businessName: campaign.config.businessName,
              limit: Math.min(pageSize, remainingRawBudget()),
              offset: checkpoint.overtureOffset,
            },
          );
          const rows = await queryLocalParquet(
            overtureExtract.localPath,
            ovtSql.sql,
            ovtSql.params,
            duckConfig,
          );
          anySourceSucceeded = true;
          checkpoint.overtureOffset += rows.length;
          const overtureFallbackCategory =
            campaign.config.categoryCodes[0] ??
            (campaign.config.businessName?.trim() ? 'business-name' : 'dental');
          const mapped = rows
            .map((r) =>
              mapOvertureRowToCandidate(r, overtureFallbackCategory),
            )
            .filter((c): c is DiscoveryRawCandidate => c !== null);
          const filtered = filterCandidatesByBbox(mapped, area.bbox);

          if (filtered.length > 0) {
            markSourceCoverageStatus('overture', 'ready');
            const batchRes = await ingestInBatches(
              businessRepo,
              discoveryRepo,
              run,
              filtered,
              {
                campaignId: campaign.id,
                denylistDomains: ctx.denylistDomains,
                countryCode: area.countryCode,
                maxRemaining: remainingRawBudget(),
                onProgress: ctx.onProgress,
                afterBatch: isFullPipeline ? runBatchQualification : undefined,
              },
              signal,
            );
            run = batchRes.run;
            if (batchRes.stopRequested) return run;
            if (batchRes.targetReached) break;
          }

          if (!isFullPipeline || rows.length < pageSize) {
            break;
          }
        }

        checkpoint.overtureStatus = 'ready';
        updateStage({ checkpoint });
        tryRecordSourceCheck(ctx.db, 'overture', 'healthy');
        discoveryRepo.appendEvent(
          campaign.id,
          'info',
          'overture_query',
          `Scanned Overture extract up to offset ${checkpoint.overtureOffset}.`,
        );
      }
    }

    // Stage 4: Foursquare OS bulk Parquet query (local extracts only)
    if (checkpoint.fsqStatus === 'pending' && canContinueDiscovery()) {
      checkpoint.stage = 'fsq_query';
      updateStage({ currentStage: 'fsq_query', checkpoint });

      const enabled = sourceEnabled.get('foursquare_os') ?? true;
      const fsqExtract =
        !enabled || payload.allowBulkParquet === false
          ? null
          : extractRepo.findReadyExtract('foursquare_os');
      if (!fsqExtract) {
        checkpoint.fsqStatus = 'skipped_no_extract';
        updateStage({ checkpoint });
        markSourceCoverageStatus('foursquare_os', enabled ? 'no_local_file' : 'disabled');
        if (enabled) {
          tryRecordSourceCheck(
            ctx.db,
            'foursquare_os',
            'needs_setup',
            'No local Foursquare OS Parquet extract registered',
          );
        }
        discoveryRepo.appendEvent(
          campaign.id,
          'info',
          'fsq_query',
          !enabled
            ? 'Foursquare OS local source is disabled in Settings; skipping.'
            : payload.allowBulkParquet === false
              ? 'Skipped heavy Foursquare OS Parquet query (battery power or < 3 GB free RAM).'
              : 'No local Foursquare OS Parquet extract cached; skipping Foursquare stage.',
        );
      } else {
        const throttleProfile = resolveHardwareThrottleProfile({
          freeSystemMB: ctx.memoryGuard?.sample().freeSystemMB ?? 4096,
          onBatteryPower: false,
        });
        const duckConfig = {
          memoryLimit: throttleProfile.duckdbMemoryLimit,
          threads: throttleProfile.duckdbThreads,
        };
        const pageSize = isFullPipeline ? 50 : remainingRawBudget();

        while (canContinueDiscovery()) {
          const fsqSql = buildFoursquareParquetSql(fsqExtract.localPath, {
            bbox: area.bbox,
            countryCode: area.countryCode ?? undefined,
            categoryCodes: campaign.config.categoryCodes,
            customCategoryTerms: customFsqTerms,
            businessName: campaign.config.businessName,
            limit: Math.min(pageSize, remainingRawBudget()),
            offset: checkpoint.fsqOffset,
          });
          const rows = await queryLocalParquet(
            fsqExtract.localPath,
            fsqSql.sql,
            fsqSql.params,
            duckConfig,
          );
          anySourceSucceeded = true;
          checkpoint.fsqOffset += rows.length;
          const fsqFallbackCategory =
            campaign.config.categoryCodes[0] ??
            (campaign.config.businessName?.trim() ? 'business-name' : 'restaurant');
          const mapped = rows
            .map((r) =>
              mapFoursquareRowToCandidate(r, fsqFallbackCategory),
            )
            .filter((c): c is DiscoveryRawCandidate => c !== null);

          if (mapped.length > 0) {
            markSourceCoverageStatus('foursquare_os', 'ready');
            const batchRes = await ingestInBatches(
              businessRepo,
              discoveryRepo,
              run,
              mapped,
              {
                campaignId: campaign.id,
                denylistDomains: ctx.denylistDomains,
                countryCode: area.countryCode,
                maxRemaining: remainingRawBudget(),
                onProgress: ctx.onProgress,
                afterBatch: isFullPipeline ? runBatchQualification : undefined,
              },
              signal,
            );
            run = batchRes.run;
            if (batchRes.stopRequested) return run;
            if (batchRes.targetReached) break;
          }

          if (!isFullPipeline || rows.length < pageSize) {
            break;
          }
        }

        checkpoint.fsqStatus = 'ready';
        updateStage({ checkpoint });
        tryRecordSourceCheck(ctx.db, 'foursquare_os', 'healthy');
        discoveryRepo.appendEvent(
          campaign.id,
          'info',
          'fsq_query',
          `Scanned Foursquare OS extract up to offset ${checkpoint.fsqOffset}.`,
        );
      }
    }

    // Stage 5: OpenStreetMap Overpass live discovery (built-in & custom OSM tags)
    if (canContinueDiscovery() && (sourceEnabled.get('osm_overpass') ?? true)) {
      checkpoint.stage = 'osm_topup';
      updateStage({ currentStage: 'osm_topup', checkpoint });

      const govSettings = quotaRepo.getGovernorSettings();
      if (!govSettings.nominatimContactEmail.trim()) {
        checkpoint.osmStatus = 'skipped_no_email';
        updateStage({ checkpoint });
        markSourceCoverageStatus('osm_overpass', 'needs_email');
        tryRecordSourceCheck(
          ctx.db,
          'osm_overpass',
          'needs_setup',
          'Configure a contact email in Settings for User-Agent compliance',
        );
        discoveryRepo.appendEvent(
          campaign.id,
          'warn',
          'osm_topup',
          'Skipped live Overpass top-up: configure a real contact email in Settings for User-Agent compliance.',
        );
      } else {
        const businessName = campaign.config.businessName?.trim() || undefined;
        const osmTargets =
          campaign.config.categoryCodes.length > 0
            ? campaign.config.categoryCodes
            : businessName
              ? ['business-name']
              : [];
        let osmHadError = false;
        for (const catCode of osmTargets) {
          if (checkpoint.osmDoneCategories.includes(catCode)) {
            continue;
          }
          if (!canContinueDiscovery()) {
            break;
          }

          const latest = discoveryRepo.getLatestRunForCampaign(campaign.id);
          if (signal.aborted || latest?.state === 'paused' || latest?.state === 'cancelled') {
            return latest ?? run;
          }

          const extCat = extendedByCode.get(catCode);
          const osmTags = extCat?.osmTags ?? [];
          if (osmTags.length === 0 && !businessName) {
            checkpoint.osmDoneCategories.push(catCode);
            updateStage({ checkpoint });
            continue;
          }

          const ql = buildOverpassQuery(
            { osmRelationId: area.osmRelationId, bbox: area.bbox },
            osmTags,
            businessName ? { businessName } : undefined,
          );

          try {
            const rawOverpass = await ctx.governor.requestJson<unknown>({
              service: 'overpass',
              url: govSettings.overpassEndpoint,
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
              body: `data=${encodeURIComponent(ql)}`,
              signal,
              requireContactEmail: true,
            });

            const parsed = parseOverpassResponse(rawOverpass, catCode, area.countryCode);
            anySourceSucceeded = true;
            markSourceCoverageStatus('osm_overpass', 'ready');
            tryRecordSourceCheck(ctx.db, 'osm_overpass', 'healthy');

            const orderedCandidates =
              isFullPipeline &&
              campaign.config.websiteFilter === 'no_website_found' &&
              parsed.candidates.length > 30
                ? [...parsed.candidates].sort((a, b) => {
                    const aHasSite = a.websiteRaw ? 1 : 0;
                    const bHasSite = b.websiteRaw ? 1 : 0;
                    return aHasSite - bHasSite;
                  })
                : parsed.candidates;

            const batchRes = await ingestInBatches(
              businessRepo,
              discoveryRepo,
              run,
              orderedCandidates,
              {
                campaignId: campaign.id,
                denylistDomains: ctx.denylistDomains,
                countryCode: area.countryCode,
                maxRemaining: remainingRawBudget(),
                onProgress: ctx.onProgress,
                afterBatch: isFullPipeline ? runBatchQualification : undefined,
              },
              signal,
            );
            run = batchRes.run;
            if (batchRes.stopRequested) return run;

            checkpoint.osmDoneCategories.push(catCode);
            updateStage({ checkpoint });
            discoveryRepo.appendEvent(
              campaign.id,
              'info',
              'osm_topup',
              `Overpass "${catCode}": ${parsed.candidates.length} parsed (${parsed.skipped} unnamed skipped).`,
            );

            if (parsed.candidates.length < 5) {
              discoveryRepo.appendEvent(
                campaign.id,
                'info',
                'osm_topup',
                `OpenStreetMap coverage for "${catCode}" was light (${parsed.candidates.length}). Continuing with additional sources / CSV or website list intake available.`,
              );
            }
          } catch (err) {
            anySourceFailed = true;
            osmHadError = true;
            const msg = err instanceof Error ? err.message : String(err);
            tryRecordSourceCheck(ctx.db, 'osm_overpass', 'degraded', msg);
            markSourceCoverageStatus('osm_overpass', 'error');
            checkpoint.osmStatus = 'failed';
            const nextCounters: DiscoveryCounters = {
              ...run.counters,
              failedRequests: run.counters.failedRequests + 1,
            };
            run = updateStage({ checkpoint, counters: nextCounters, lastError: msg });
            discoveryRepo.appendEvent(
              campaign.id,
              'error',
              'osm_topup',
              `${msg} Continuing with additional sources.`,
            );
            break;
          }
        }

        if (!osmHadError) {
          checkpoint.osmStatus = 'ready';
          updateStage({ checkpoint });
        }
      }
    }

    // Stage 6: Wikidata SPARQL public fallback/supplement (only when full_pipeline still needs matches)
    if (
      isFullPipeline &&
      canContinueDiscovery() &&
      (sourceEnabled.get('wikidata') ?? true) &&
      checkpoint.wikidataStatus === 'pending'
    ) {
      checkpoint.stage = 'wikidata_query';
      updateStage({ currentStage: 'wikidata_query', checkpoint });

      const businessName = campaign.config.businessName?.trim() || undefined;
      const wikidataTargets =
        campaign.config.categoryCodes.length > 0
          ? campaign.config.categoryCodes
          : businessName
            ? ['business-name']
            : [];

      for (const catCode of wikidataTargets) {
        if (checkpoint.wikidataDoneCategories.includes(catCode)) continue;
        if (!canContinueDiscovery()) break;

        const latest = discoveryRepo.getLatestRunForCampaign(campaign.id);
        if (signal.aborted || latest?.state === 'paused' || latest?.state === 'cancelled') {
          return latest ?? run;
        }

        const extCat = extendedByCode.get(catCode);
        const keywords = businessName
          ? [businessName]
          : extCat?.wikidataTerms.length
            ? extCat.wikidataTerms
            : [extCat?.name ?? catCode.replace(/-/g, ' ')];
        const sparql = buildWikidataBboxSparqlQuery({
          bbox: area.bbox,
          keywords,
          limit: Math.min(80, Math.max(25, remainingRawBudget())),
        });

        try {
          const rawWd = await ctx.governor.requestJson<unknown>({
            service: 'wikidata',
            url: `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
            method: 'GET',
            headers: { Accept: 'application/sparql-results+json' },
            signal,
            requireContactEmail: false,
            maxRetries: 1,
          });
          const candidates = parseWikidataSparqlResponse(rawWd, {
            categoryCode: catCode,
            city: location.city,
            state: location.state,
            countryCode: area.countryCode,
          });
          anySourceSucceeded = true;
          markSourceCoverageStatus('wikidata', 'ready');
          tryRecordSourceCheck(ctx.db, 'wikidata', 'healthy');

          if (candidates.length > 0) {
            const batchRes = await ingestInBatches(
              businessRepo,
              discoveryRepo,
              run,
              candidates,
              {
                campaignId: campaign.id,
                denylistDomains: ctx.denylistDomains,
                countryCode: area.countryCode,
                maxRemaining: remainingRawBudget(),
                onProgress: ctx.onProgress,
                afterBatch: runBatchQualification,
              },
              signal,
            );
            run = batchRes.run;
            if (batchRes.stopRequested) return run;
          }

          checkpoint.wikidataDoneCategories.push(catCode);
          updateStage({ checkpoint });
          discoveryRepo.appendEvent(
            campaign.id,
            'info',
            'wikidata_query',
            `Wikidata "${catCode}": ${candidates.length} candidate(s) found.`,
          );
        } catch (err) {
          anySourceFailed = true;
          const msg = err instanceof Error ? err.message : String(err);
          if (!run.lastError) {
            run = updateStage({ lastError: msg });
          }
          tryRecordSourceCheck(ctx.db, 'wikidata', 'degraded', msg);
          markSourceCoverageStatus('wikidata', 'degraded');
          discoveryRepo.appendEvent(
            campaign.id,
            'warn',
            'wikidata_query',
            `Wikidata supplement unavailable (${msg}); continuing cleanly with collected results.`,
          );
        }
      }

      checkpoint.wikidataStatus = 'ready';
      updateStage({ checkpoint });
    }

    const businessNameNeedle = campaign.config.businessName?.trim() || undefined;
    if (businessNameNeedle && run.counters.retrieved === 0 && canContinueDiscovery()) {
      const syntheticCandidate: DiscoveryRawCandidate = {
        sourceCode: 'manual',
        sourceRef: `manual_search:${campaign.id}:${businessNameNeedle.toLowerCase()}`,
        recordLicence: null,
        displayName: businessNameNeedle,
        categoryCode: campaign.config.categoryCodes[0] ?? 'business-name',
        lat: null,
        lon: null,
        address: {
          ...(location.city ? { locality: location.city } : {}),
          ...(location.state ? { region: location.state } : {}),
          ...(area.countryCode ? { countryCode: area.countryCode } : {}),
        },
        city: location.city || null,
        state: location.state || null,
        countryCode: area.countryCode,
        phoneRaw: null,
        websiteRaw: null,
        emailRaw: null,
        notes: 'manual_search',
        rawPayload: {
          sourceName: 'manual_search',
          businessName: businessNameNeedle,
          locality: location.city || null,
          countryCode: area.countryCode,
        },
      };

      const batchRes = await ingestInBatches(
        businessRepo,
        discoveryRepo,
        run,
        [syntheticCandidate],
        {
          campaignId: campaign.id,
          denylistDomains: ctx.denylistDomains,
          countryCode: area.countryCode,
          maxRemaining: remainingRawBudget(),
          onProgress: ctx.onProgress,
          afterBatch: isFullPipeline ? runBatchQualification : undefined,
        },
        signal,
      );
      run = batchRes.run;
      if (batchRes.stopRequested) return run;
      anySourceSucceeded = true;
      discoveryRepo.appendEvent(
        campaign.id,
        'info',
        run.currentStage,
        `No map/directory results for "${businessNameNeedle}"; ingested synthetic manual_search candidate for web-search qualification.`,
      );
    }

    if (anySourceFailed && !anySourceSucceeded && run.counters.retrieved === 0) {
      throw new Error(run.lastError ?? 'All discovery sources failed and 0 candidates were found.');
    }

    // Final qualification sweep for any remaining 'discovered' rows in full_pipeline
    if (isFullPipeline && canContinueDiscovery()) {
      checkpoint.stage = 'qualify_batch';
      updateStage({ currentStage: 'qualify_batch', checkpoint });
      while (canContinueDiscovery()) {
        const latest = discoveryRepo.getLatestRunForCampaign(campaign.id);
        if (signal.aborted || latest?.state === 'paused' || latest?.state === 'cancelled') {
          return latest ?? run;
        }
        const pendingRow = ctx.db
          .prepare<[string], { cnt: number }>(
            `SELECT COUNT(*) AS cnt
             FROM campaign_business cb
             JOIN business b ON b.id = cb.business_id
             WHERE cb.campaign_id = ? AND cb.stage = 'discovered' AND b.merged_into_id IS NULL`,
          )
          .get(campaign.id);
        if (!pendingRow || pendingRow.cnt === 0) {
          break;
        }
        const res = await runBatchQualification(run);
        run = res.run;
        if (res.targetReached) {
          break;
        }
      }
    }

    const finalCoverageSummary = isFullPipeline
      ? evaluateQualifiedMatchesForCampaign(ctx.db, campaign, run.sourceCoverage)
      : null;
    const finalSourceCoverage =
      finalCoverageSummary?.sourceCoverage ??
      syncCampaignSourceCoverageRetrieved(ctx.db, campaign.id, run.sourceCoverage);

    // Stage 7: Complete
    checkpoint.stage = 'completed';
    const finalRun = updateStage({
      state: 'completed',
      currentStage: 'completed',
      checkpoint,
      qualifiedMatchedCount:
        finalCoverageSummary?.qualifiedMatchedCount ?? run.qualifiedMatchedCount,
      rawCheckedCount: finalCoverageSummary?.rawCheckedCount ?? run.counters.created,
      sourceCoverage: finalSourceCoverage,
      lastError: null,
    });
    ctx.db.prepare("UPDATE campaign SET status = 'done' WHERE id = ?").run(campaign.id);
    discoveryRepo.appendEvent(
      campaign.id,
      'info',
      'completed',
      isFullPipeline
        ? `Search finished: ${finalRun.qualifiedMatchedCount} of ${qualifiedGoal} target qualified lead(s) matched (${finalRun.rawCheckedCount} businesses checked, ${finalRun.counters.created} newly added).`
        : `Discovery finished: ${finalRun.counters.created} created, ${finalRun.counters.duplicates} duplicates linked, ${finalRun.counters.mergeReviews} awaiting merge review.`,
    );
    return finalRun;
  } catch (err) {
    if (signal.aborted) {
      const latest = discoveryRepo.getLatestRunForCampaign(campaign.id);
      if (latest && latest.state === 'running') {
        return updateStage({ state: 'paused' });
      }
      return latest ?? run;
    }

    const message = err instanceof Error ? err.message : String(err);
    ctx.db.prepare("UPDATE campaign SET status = 'paused' WHERE id = ?").run(campaign.id);
    discoveryRepo.appendEvent(campaign.id, 'error', run.currentStage, message);
    return updateStage({
      state: 'failed',
      lastError: message,
    });
  }
}
