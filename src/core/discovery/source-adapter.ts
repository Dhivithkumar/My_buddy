import type { AreaResolution } from './area';
import type { DiscoveryRawCandidate } from './types';

export interface SourceDiscoveryQuery {
  campaignId: string;
  area: AreaResolution;
  categoryCode: string;
  searchKeywords: readonly string[];
  osmTags: readonly string[];
  limit: number;
  allowBulkParquet: boolean;
}

export interface SourceAdapterBatchResult {
  sourceCode: 'overture' | 'foursquare_os' | 'osm_overpass' | 'wikidata';
  status: 'ok' | 'skipped' | 'error';
  candidates: DiscoveryRawCandidate[];
  message: string;
}

export interface DiscoverySourceAdapter {
  readonly sourceCode: SourceAdapterBatchResult['sourceCode'];
  readonly displayName: string;
  readonly licence: string;
  discover(query: SourceDiscoveryQuery, signal: AbortSignal): Promise<SourceAdapterBatchResult>;
}
