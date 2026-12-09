import { getLocalDayBoundsIso } from '../../core/ids';
import { normalizeCrmStage } from '../../core/crm';
import { buildLeadScoreSummaryText } from '../../core/scoring/explanation';
import type { ScoringTargetAreaBbox } from '../../core/scoring/types';
import type { WebsiteClassification } from '../../core/webintel/types';
import type { ListProspectsInput } from '../../shared/schemas';
import { ListProspectsInputSchema } from '../../shared/schemas';
import type {
  BusinessIntelBundle,
  ProspectListItem,
  ProspectListResult,
  ScoreComponentItem,
  SharedContactType,
  SharedOpportunityConfidence,
  SharedVerificationLevel,
  SharedWebsiteClassification,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { mapBusinessRow } from './business-repo';
import { OpportunityRepository } from './opportunity-repo';
import { ScoreRepository } from './score-repo';

interface ProspectJoinRow {
  // Business fields
  id: string;
  display_name: string;
  name_norm: string;
  category_code: string;
  lat: number | null;
  lon: number | null;
  geohash7: string | null;
  address_json: string;
  city: string | null;
  state: string | null;
  country_code: string | null;
  primary_phone_e164: string | null;
  primary_phone_raw: string | null;
  registrable_domain: string | null;
  website_raw: string | null;
  email_raw: string | null;
  notes: string | null;
  status: string;
  do_not_contact: number;
  merged_into_id: string | null;
  lost_reason: string | null;
  lost_at: string | null;
  crm_stage_updated_at: string | null;
  created_at: string;
  updated_at: string;

  // Derived intel fields
  website_classification: SharedWebsiteClassification | null;
  website_url: string | null;
  best_contact_value: string | null;
  best_contact_type: SharedContactType | null;
  best_contact_verification: SharedVerificationLevel | null;
  contact_tier: 'sendable_email' | 'phone_only' | 'social_only' | 'none';
  top_opp_code: string | null;
  top_opp_title: string | null;
  top_opp_confidence: SharedOpportunityConfidence | null;
  top_opp_inferred: number | null;
  score_total: number | null;
  score_displayed: number | null;
  score_weights_version: string | null;
  score_components_json: string | null;
  campaign_stage: string | null;
}

const BASE_PROSPECT_CTE = (campaignIdParam: string | null) => `
  WITH scored_view AS (
    SELECT
      b.*,
      COALESCE(
        (SELECT w.classification FROM website w
         WHERE w.business_id = b.id
         ORDER BY
           CASE w.classification
             WHEN 'CONFIRMED_OFFICIAL_WEBSITE' THEN 1
             WHEN 'WEBSITE_POSSIBLY_OUTDATED' THEN 2
             WHEN 'WEBSITE_FOUND_BUT_UNVERIFIED' THEN 3
             WHEN 'WEBSITE_INACCESSIBLE' THEN 4
             WHEN 'NO_WEBSITE_FOUND' THEN 5
             ELSE 6
           END ASC,
           w.ownership_score DESC
         LIMIT 1),
        (SELECT TRIM(f.value_json, '"') FROM fact f
         WHERE f.business_id = b.id
           AND f.key = 'website_classification'
           AND f.status IN ('observed', 'verified')
         ORDER BY f.source_rank ASC, f.created_at DESC
         LIMIT 1)
      ) AS website_classification,
      (SELECT COALESCE(w.final_url, w.url) FROM website w
       WHERE w.business_id = b.id
       ORDER BY w.ownership_score DESC, w.updated_at DESC
       LIMIT 1) AS website_url,
      (SELECT c.value_norm FROM contact_point c
       WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
       ORDER BY
         CASE
           WHEN c.type = 'email' AND c.verification_level IN ('human_confirmed', 'published_on_official_site') THEN 1
           WHEN c.type = 'email' AND c.verification_level = 'mx_present' AND c.source_evidence_id IS NOT NULL THEN 1
           WHEN c.type IN ('phone', 'whatsapp') THEN 2
           WHEN c.type = 'social' THEN 3
           ELSE 4
         END ASC,
         c.is_primary DESC,
         c.updated_at DESC
       LIMIT 1) AS best_contact_value,
      (SELECT c.type FROM contact_point c
       WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
       ORDER BY
         CASE
           WHEN c.type = 'email' AND c.verification_level IN ('human_confirmed', 'published_on_official_site') THEN 1
           WHEN c.type = 'email' AND c.verification_level = 'mx_present' AND c.source_evidence_id IS NOT NULL THEN 1
           WHEN c.type IN ('phone', 'whatsapp') THEN 2
           WHEN c.type = 'social' THEN 3
           ELSE 4
         END ASC,
         c.is_primary DESC,
         c.updated_at DESC
       LIMIT 1) AS best_contact_type,
      (SELECT c.verification_level FROM contact_point c
       WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
       ORDER BY
         CASE
           WHEN c.type = 'email' AND c.verification_level IN ('human_confirmed', 'published_on_official_site') THEN 1
           WHEN c.type = 'email' AND c.verification_level = 'mx_present' AND c.source_evidence_id IS NOT NULL THEN 1
           WHEN c.type IN ('phone', 'whatsapp') THEN 2
           WHEN c.type = 'social' THEN 3
           ELSE 4
         END ASC,
         c.is_primary DESC,
         c.updated_at DESC
       LIMIT 1) AS best_contact_verification,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM contact_point c
          WHERE c.business_id = b.id AND c.suppressed = 0 AND c.type = 'email'
            AND (
              c.verification_level IN ('human_confirmed', 'published_on_official_site')
              OR (c.verification_level = 'mx_present' AND c.source_evidence_id IS NOT NULL)
            )
        ) THEN 'sendable_email'
        WHEN EXISTS (
          SELECT 1 FROM contact_point c
          WHERE c.business_id = b.id AND c.suppressed = 0
            AND c.verification_level != 'invalid' AND c.type IN ('phone', 'whatsapp')
        ) THEN 'phone_only'
        WHEN EXISTS (
          SELECT 1 FROM contact_point c
          WHERE c.business_id = b.id AND c.suppressed = 0
            AND c.verification_level != 'invalid' AND c.type = 'social'
        ) THEN 'social_only'
        ELSE 'none'
      END AS contact_tier,
      (SELECT o.code FROM opportunity o
       WHERE o.business_id = b.id AND o.status = 'active'
       ORDER BY
         CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC,
         o.inferred ASC,
         o.updated_at DESC
       LIMIT 1) AS top_opp_code,
      (SELECT o.title FROM opportunity o
       WHERE o.business_id = b.id AND o.status = 'active'
       ORDER BY
         CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC,
         o.inferred ASC,
         o.updated_at DESC
       LIMIT 1) AS top_opp_title,
      (SELECT o.confidence FROM opportunity o
       WHERE o.business_id = b.id AND o.status = 'active'
       ORDER BY
         CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC,
         o.inferred ASC,
         o.updated_at DESC
       LIMIT 1) AS top_opp_confidence,
      (SELECT o.inferred FROM opportunity o
       WHERE o.business_id = b.id AND o.status = 'active'
       ORDER BY
         CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC,
         o.inferred ASC,
         o.updated_at DESC
       LIMIT 1) AS top_opp_inferred,
      ${
        campaignIdParam
          ? `(SELECT sc.total FROM score sc WHERE sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_total,
             (SELECT sc.displayed_total FROM score sc WHERE sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_displayed,
             (SELECT sc.weights_version FROM score sc WHERE sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_weights_version,
             (SELECT sc.components_json FROM score sc WHERE sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_components_json,
             (SELECT cb.stage FROM campaign_business cb WHERE cb.business_id = b.id AND cb.campaign_id = ? LIMIT 1) AS campaign_stage`
          : `(SELECT sc.total FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_total,
             (SELECT sc.displayed_total FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_displayed,
             (SELECT sc.weights_version FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_weights_version,
             (SELECT sc.components_json FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1) AS score_components_json,
             NULL AS campaign_stage`
      }
    FROM business b
  )
`;

const HAS_ACTIVE_EMAIL_SQL =
  "EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = sv.id AND c.suppressed = 0 AND c.verification_level != 'invalid' AND c.type = 'email')";

export class IntelQueryRepository {
  private readonly oppRepo: OpportunityRepository;
  private readonly scoreRepo: ScoreRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.oppRepo = new OpportunityRepository(db);
    this.scoreRepo = new ScoreRepository(db);
  }

  listProspects(rawInput: ListProspectsInput = {}): ProspectListResult {
    const filters = ListProspectsInputSchema.parse(rawInput);
    const campaignIdParam = filters.campaignId?.trim() || null;

    const cteParams: Array<string | number> = [];
    if (campaignIdParam) {
      cteParams.push(
        campaignIdParam,
        campaignIdParam,
        campaignIdParam,
        campaignIdParam,
        campaignIdParam,
      );
    }

    const conditions: string[] = [];
    const filterParams: Array<string | number> = [];

    if (!filters.includeMerged) {
      conditions.push('sv.merged_into_id IS NULL');
    }

    if (campaignIdParam) {
      conditions.push(
        `EXISTS (SELECT 1 FROM campaign_business cb WHERE cb.business_id = sv.id AND cb.campaign_id = ?)`,
      );
      filterParams.push(campaignIdParam);
    }

    if (filters.categoryCode) {
      conditions.push('sv.category_code = ?');
      filterParams.push(filters.categoryCode);
    }

    if (filters.websiteClassification) {
      conditions.push('sv.website_classification = ?');
      filterParams.push(filters.websiteClassification);
    }

    if (filters.contactQuality) {
      if (filters.contactQuality === 'has_email') {
        conditions.push(HAS_ACTIVE_EMAIL_SQL);
      } else {
        conditions.push('sv.contact_tier = ?');
        filterParams.push(filters.contactQuality);
      }
    }

    if (filters.opportunityOrService?.trim()) {
      const term = filters.opportunityOrService.trim();
      conditions.push(
        `EXISTS (
           SELECT 1 FROM opportunity o
           LEFT JOIN service s ON s.id = o.service_id
           WHERE o.business_id = sv.id AND o.status = 'active'
             AND (o.code = ? OR s.code = ? OR LOWER(o.title) LIKE ?)
         )`,
      );
      filterParams.push(term, term, `%${term.toLowerCase()}%`);
    }

    if (filters.minScore !== undefined) {
      conditions.push('sv.score_total IS NOT NULL AND sv.score_total >= ?');
      filterParams.push(filters.minScore);
    }

    if (filters.maxScore !== undefined) {
      conditions.push('sv.score_total IS NOT NULL AND sv.score_total <= ?');
      filterParams.push(filters.maxScore);
    }

    if (filters.crmStage) {
      conditions.push('LOWER(sv.status) = ?');
      filterParams.push(filters.crmStage.toLowerCase());
    }

    if (filters.quickFilter) {
      switch (filters.quickFilter) {
        case 'best_opportunities':
          conditions.push(
            `(EXISTS (SELECT 1 FROM opportunity o WHERE o.business_id = sv.id AND o.status = 'active' AND o.inferred = 0 AND o.confidence IN ('high', 'med')) OR (sv.score_total IS NOT NULL AND sv.score_total >= 55))`,
          );
          break;
        case 'no_website':
          conditions.push("sv.website_classification = 'NO_WEBSITE_FOUND'");
          break;
        case 'no_website_with_email':
          conditions.push(`sv.website_classification = 'NO_WEBSITE_FOUND' AND ${HAS_ACTIVE_EMAIL_SQL}`);
          break;
        case 'outdated_website':
          conditions.push("sv.website_classification = 'WEBSITE_POSSIBLY_OUTDATED'");
          break;
        case 'website_problems':
          conditions.push(
            "sv.website_classification IN ('NO_WEBSITE_FOUND', 'WEBSITE_POSSIBLY_OUTDATED', 'WEBSITE_INACCESSIBLE')",
          );
          break;
        case 'verified_email':
          conditions.push("sv.contact_tier = 'sendable_email'");
          break;
        case 'phone_or_whatsapp':
          conditions.push(
            `EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = sv.id AND c.suppressed = 0 AND c.verification_level != 'invalid' AND c.type IN ('phone', 'whatsapp'))`,
          );
          break;
        case 'high_score':
          conditions.push('sv.score_total IS NOT NULL AND sv.score_total >= 65');
          break;
        case 'not_contacted':
          conditions.push(
            `sv.status IN ('Discovered', 'Qualified', 'Drafted') AND NOT EXISTS (SELECT 1 FROM message m WHERE m.business_id = sv.id AND m.direction = 'out')`,
          );
          break;
        case 'contacted':
          conditions.push(
            `(sv.status IN ('Sent', 'Replied', 'Meeting', 'Won') OR EXISTS (SELECT 1 FROM message m WHERE m.business_id = sv.id AND m.direction = 'out'))`,
          );
          break;
        case 'replied':
          conditions.push(
            `(sv.status IN ('Replied', 'Meeting', 'Won') OR EXISTS (SELECT 1 FROM reply r WHERE r.business_id = sv.id AND r.status = 'active'))`,
          );
          break;
        case 'followup_due': {
          const { endIso } = getLocalDayBoundsIso();
          conditions.push(
            `EXISTS (SELECT 1 FROM reminder rm WHERE rm.business_id = sv.id AND rm.status = 'pending' AND rm.due_at <= ?)`,
          );
          filterParams.push(endIso);
          break;
        }
      }
    }

    if (filters.search?.trim()) {
      const term = `%${filters.search.trim().toLowerCase()}%`;
      conditions.push(
        `(LOWER(sv.display_name) LIKE ? OR LOWER(COALESCE(sv.city, '')) LIKE ? OR LOWER(COALESCE(sv.registrable_domain, '')) LIKE ? OR LOWER(COALESCE(sv.best_contact_value, '')) LIKE ?)`,
      );
      filterParams.push(term, term, term, term);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const cteSql = BASE_PROSPECT_CTE(campaignIdParam);

    const countRow = this.db
      .prepare<Array<string | number>, { total_count: number }>(
        `${cteSql} SELECT COUNT(*) AS total_count FROM scored_view sv ${whereSql}`,
      )
      .get(...cteParams, ...filterParams);

    const totalCount = countRow?.total_count ?? 0;

    let orderBySql = '';
    switch (filters.sortBy) {
      case 'score_asc':
        orderBySql =
          'CASE WHEN sv.score_total IS NULL THEN 1 ELSE 0 END ASC, sv.score_total ASC, sv.display_name ASC';
        break;
      case 'opportunity':
        orderBySql =
          "CASE sv.top_opp_confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 WHEN 'low' THEN 3 ELSE 4 END ASC, COALESCE(sv.score_total, -1) DESC, sv.display_name ASC";
        break;
      case 'name_asc':
        orderBySql = 'LOWER(sv.display_name) ASC';
        break;
      case 'score_desc':
      default:
        orderBySql =
          'CASE WHEN sv.score_total IS NULL THEN 1 ELSE 0 END ASC, sv.score_total DESC, sv.display_name ASC';
        break;
    }

    const rows = this.db
      .prepare<Array<string | number>, ProspectJoinRow>(
        `${cteSql}
         SELECT sv.*
         FROM scored_view sv
         ${whereSql}
         ORDER BY ${orderBySql}
         LIMIT ? OFFSET ?`,
      )
      .all(...cteParams, ...filterParams, filters.limit, filters.offset);

    const items: ProspectListItem[] = rows.map((row) => {
      let summaryReason: string | null = null;
      if (row.score_displayed !== null && row.score_weights_version && row.score_components_json) {
        try {
          const parsedComps = JSON.parse(row.score_components_json) as ScoreComponentItem[];
          summaryReason = buildLeadScoreSummaryText(
            row.score_displayed,
            row.score_weights_version,
            parsedComps,
          );
        } catch {
          summaryReason = null;
        }
      }

      return {
        business: mapBusinessRow(row),
        websiteClassification: row.website_classification,
        websiteUrl: row.website_url,
        bestContactValue: row.best_contact_value,
        bestContactType: row.best_contact_type,
        bestContactVerification: row.best_contact_verification,
        topOpportunityCode: row.top_opp_code,
        topOpportunityTitle: row.top_opp_title,
        topOpportunityConfidence: row.top_opp_confidence,
        topOpportunityInferred:
          row.top_opp_inferred === null ? null : row.top_opp_inferred === 1,
        scoreTotal: row.score_total,
        scoreDisplayed: row.score_displayed,
        scoreWeightsVersion: row.score_weights_version,
        scoreSummaryReason: summaryReason,
        stage: normalizeCrmStage(row.status),
      };
    });

    return { items, totalCount };
  }

  getBusinessIntelBundle(
    businessId: string,
    campaignId: string | null = null,
  ): BusinessIntelBundle {
    const opportunities = this.oppRepo.listByBusiness(businessId, true);
    const currentScore = this.scoreRepo.getCurrentScore(businessId, campaignId);
    const scoreHistory = this.scoreRepo.listHistory(businessId, campaignId);

    return {
      businessId,
      opportunities,
      currentScore,
      scoreHistory,
    };
  }

  listDistinctTargetAreaBboxesForCampaign(
    locations: ReadonlyArray<{ country: string; state?: string; city: string }>,
  ): ScoringTargetAreaBbox[] {
    const results: ScoringTargetAreaBbox[] = [];
    for (const loc of locations) {
      const key = [
        loc.city.trim().toLowerCase(),
        (loc.state ?? '').trim().toLowerCase(),
        loc.country.trim().toLowerCase(),
      ]
        .filter((p) => p.length > 0)
        .join('|');

      const row = this.db
        .prepare<
          [string],
          { query: string; display_name: string; country_code: string | null; bbox_json: string }
        >('SELECT query, display_name, country_code, bbox_json FROM area_cache WHERE query = ?')
        .get(key);
      if (!row) continue;

      try {
        const bbox = JSON.parse(row.bbox_json) as {
          minLon: number;
          minLat: number;
          maxLon: number;
          maxLat: number;
        };
        if (
          typeof bbox.minLon === 'number' &&
          typeof bbox.minLat === 'number' &&
          typeof bbox.maxLon === 'number' &&
          typeof bbox.maxLat === 'number'
        ) {
          results.push({
            queryKey: row.query,
            displayName: row.display_name,
            countryCode: row.country_code,
            minLon: bbox.minLon,
            minLat: bbox.minLat,
            maxLon: bbox.maxLon,
            maxLat: bbox.maxLat,
          });
        }
      } catch {
        // ignore invalid cached bbox safely
      }
    }
    return results;
  }

  resolveEffectiveWebsiteClassification(businessId: string): {
    classification: WebsiteClassification | null;
    hasCheckedFact: boolean;
    hasOfficialVerified: boolean;
  } {
    const websites = this.db
      .prepare<[string], { classification: WebsiteClassification }>(
        `SELECT classification FROM website WHERE business_id = ?
         ORDER BY
           CASE classification
             WHEN 'CONFIRMED_OFFICIAL_WEBSITE' THEN 1
             WHEN 'WEBSITE_POSSIBLY_OUTDATED' THEN 2
             WHEN 'WEBSITE_FOUND_BUT_UNVERIFIED' THEN 3
             WHEN 'WEBSITE_INACCESSIBLE' THEN 4
             WHEN 'NO_WEBSITE_FOUND' THEN 5
             ELSE 6
           END ASC,
           ownership_score DESC`,
      )
      .all(businessId);

    const activeClassFact = this.db
      .prepare<[string], { value_json: string }>(
        `SELECT value_json FROM fact
         WHERE business_id = ? AND key = 'website_classification' AND status IN ('observed', 'verified')
         ORDER BY source_rank ASC, created_at DESC LIMIT 1`,
      )
      .get(businessId);

    let factClass: WebsiteClassification | null = null;
    if (activeClassFact) {
      try {
        factClass = JSON.parse(activeClassFact.value_json) as WebsiteClassification;
      } catch {
        factClass = null;
      }
    }

    const classification = factClass ?? websites[0]?.classification ?? null;
    const hasOfficialVerified =
      classification === 'CONFIRMED_OFFICIAL_WEBSITE' ||
      classification === 'WEBSITE_POSSIBLY_OUTDATED';

    return {
      classification,
      hasCheckedFact: Boolean(activeClassFact) || websites.length > 0,
      hasOfficialVerified,
    };
  }
}
