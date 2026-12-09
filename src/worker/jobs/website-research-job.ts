import type { Dispatcher } from 'undici';
import type { SqliteDatabase } from '../../db/client';
import { CampaignRepository } from '../../db/repo/campaign-repo';
import { ResearchBundleRepository } from '../../db/repo/research-bundle-repo';
import type { GlobalRateGovernor } from '../governor';
import type { MemoryGuard } from '../memory-guard';
import type { DnsAndTlsAdapter } from '../webintel/dns-tls';
import { researchBusinessWebPresence } from '../webintel/research-pipeline';

export interface CampaignWebsiteResearchPayload {
  campaignId: string;
  recheckStaleOnly: boolean;
  enableCandidateProbe: boolean;
  enableCtLookup: boolean;
  limit: number;
}

export interface BusinessWebsiteResearchPayload {
  businessId: string;
  manualCandidateUrl?: string;
  enableCandidateProbe: boolean;
  enableCtLookup: boolean;
}

export interface ResearchProgressReporter {
  onProgress: (event: {
    campaignId?: string;
    businessId?: string;
    processed: number;
    total: number;
    status: 'queued' | 'running' | 'completed' | 'failed';
    message?: string;
  }) => void;
}

export async function executeCampaignWebsiteResearchJob(
  db: SqliteDatabase,
  deps: {
    denylist: ReadonlySet<string>;
    governor: GlobalRateGovernor;
    memoryGuard: MemoryGuard;
    reporter?: ResearchProgressReporter;
    dnsTlsAdapter?: DnsAndTlsAdapter;
    sharedDispatcher?: Dispatcher;
  },
  payload: CampaignWebsiteResearchPayload,
  signal: AbortSignal,
): Promise<{ processed: number; total: number }> {
  const campaignRepo = new CampaignRepository(db);
  const bundleRepo = new ResearchBundleRepository(db);
  const campaign = campaignRepo.getById(payload.campaignId);
  if (!campaign) {
    throw new Error(`Campaign ${payload.campaignId} not found`);
  }

  const businessIds = bundleRepo.listCampaignBusinessIdsForResearch(
    payload.campaignId,
    payload.limit,
    payload.recheckStaleOnly,
  );
  const total = businessIds.length;
  let processed = 0;

  deps.reporter?.onProgress({
    campaignId: payload.campaignId,
    processed: 0,
    total,
    status: 'running',
    message: `Starting website research for ${total} business(es)`,
  });

  for (const businessId of businessIds) {
    if (signal.aborted) {
      throw new Error('Campaign website research interrupted for shutdown');
    }

    const mem = deps.memoryGuard.sample();
    if (mem.paused) {
      deps.reporter?.onProgress({
        campaignId: payload.campaignId,
        processed,
        total,
        status: 'running',
        message: 'Waiting for free RAM (> 2.5 GB) before continuing website checks',
      });
      while (deps.memoryGuard.sample().paused) {
        if (signal.aborted) {
          throw new Error('Cancelled while paused on memory guard');
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    bundleRepo.updateCampaignBusinessStage(payload.campaignId, businessId, 'researching');
    await researchBusinessWebPresence(db, businessId, {
      denylist: deps.denylist,
      governor: deps.governor,
      dnsTlsAdapter: deps.dnsTlsAdapter,
      sharedDispatcher: deps.sharedDispatcher,
      signal,
      enableCandidateProbe: payload.enableCandidateProbe,
      enableCtLookup: payload.enableCtLookup,
    });
    bundleRepo.updateCampaignBusinessStage(payload.campaignId, businessId, 'researched');

    processed += 1;
    deps.reporter?.onProgress({
      campaignId: payload.campaignId,
      businessId,
      processed,
      total,
      status: 'running',
    });
  }

  deps.reporter?.onProgress({
    campaignId: payload.campaignId,
    processed,
    total,
    status: 'completed',
    message: `Completed website research for ${processed}/${total} business(es)`,
  });

  return { processed, total };
}

export async function executeSingleBusinessResearchJob(
  db: SqliteDatabase,
  deps: {
    denylist: ReadonlySet<string>;
    governor: GlobalRateGovernor;
    reporter?: ResearchProgressReporter;
  },
  payload: BusinessWebsiteResearchPayload,
  signal: AbortSignal,
): Promise<{ overallClassification: string; websitesChecked: number; contactsPersisted: number }> {
  deps.reporter?.onProgress({
    businessId: payload.businessId,
    processed: 0,
    total: 1,
    status: 'running',
  });

  const result = await researchBusinessWebPresence(db, payload.businessId, {
    denylist: deps.denylist,
    governor: deps.governor,
    signal,
    enableCandidateProbe: payload.enableCandidateProbe,
    enableCtLookup: payload.enableCtLookup,
    manualCandidateUrl: payload.manualCandidateUrl,
  });

  deps.reporter?.onProgress({
    businessId: payload.businessId,
    processed: 1,
    total: 1,
    status: 'completed',
    message: `Website classification: ${result.overallClassification}`,
  });

  return {
    overallClassification: result.overallClassification,
    websitesChecked: result.websitesChecked,
    contactsPersisted: result.contactsPersisted,
  };
}
