import { normalizeCrmStage } from '../../core/crm';
import type {
  ExportActivityRow,
  ExportContactRow,
  ExportProspectRow,
  ExportScoreComponentRow,
} from '../../core/export';
import { buildLeadScoreSummaryText } from '../../core/scoring/explanation';
import type { ListProspectsInput } from '../../shared/schemas';
import { ListProspectsInputSchema } from '../../shared/schemas';
import type {
  ScoreComponentItem,
  SharedOpportunityConfidence,
  SharedVerificationLevel,
  SharedWebsiteClassification,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface ExportProspectDbRow {
  id: string;
  display_name: string;
  category_code: string;
  city: string | null;
  state: string | null;
  country_code: string | null;
  status: string;
  lost_reason: string | null;
  created_at: string;
  updated_at: string;
  website_url: string | null;
  website_classification: SharedWebsiteClassification | null;
  best_contact_value: string | null;
  best_contact_type: string | null;
  best_contact_verification: SharedVerificationLevel | null;
  top_opp_title: string | null;
  top_opp_confidence: SharedOpportunityConfidence | null;
  score_displayed: number | null;
  score_weights_version: string | null;
  score_components_json: string | null;
}

interface SourceAttributionRow {
  business_id: string;
  source_code: string;
  source_ref: string;
  source_licence: string;
  record_licence: string | null;
}

interface ExportContactDbRow {
  business_id: string;
  business_name: string;
  type: string;
  value: string;
  verification_level: SharedVerificationLevel;
  is_primary: number;
  suppressed: number;
  source_evidence_id: string | null;
  evidence_url: string | null;
  evidence_kind: string | null;
}

interface ExportActivityDbRow {
  business_id: string;
  business_name: string;
  actor_type: string;
  type: string;
  title: string;
  body: string | null;
  created_at: string;
}

function buildFilterConditions(
  filters: ReturnType<typeof ListProspectsInputSchema.parse>,
  selectedBusinessIds?: readonly string[],
): {
  campaignIdParam: string | null;
  whereSql: string;
  params: Array<string | number>;
} {
  const campaignIdParam = filters.campaignId?.trim() || null;
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (selectedBusinessIds && selectedBusinessIds.length > 0) {
    const placeholders = selectedBusinessIds.map(() => '?').join(',');
    conditions.push(`b.id IN (${placeholders})`);
    params.push(...selectedBusinessIds);
    return {
      campaignIdParam,
      whereSql: `WHERE ${conditions.join(' AND ')}`,
      params,
    };
  }

  if (!filters.includeMerged) {
    conditions.push('b.merged_into_id IS NULL');
  }
  if (campaignIdParam) {
    conditions.push(
      'EXISTS (SELECT 1 FROM campaign_business cb WHERE cb.business_id = b.id AND cb.campaign_id = ?)',
    );
    params.push(campaignIdParam);
  }
  if (filters.categoryCode) {
    conditions.push('b.category_code = ?');
    params.push(filters.categoryCode);
  }
  if (filters.crmStage) {
    conditions.push('LOWER(b.status) = ?');
    params.push(filters.crmStage.toLowerCase());
  }
  if (filters.websiteClassification) {
    conditions.push(
      `(SELECT w.classification FROM website w WHERE w.business_id = b.id ORDER BY w.ownership_score DESC LIMIT 1) = ?`,
    );
    params.push(filters.websiteClassification);
  }
  if (filters.contactQuality) {
    if (filters.contactQuality === 'sendable_email') {
      conditions.push(
        `EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = b.id AND c.suppressed = 0 AND c.type = 'email' AND (c.verification_level IN ('human_confirmed', 'published_on_official_site') OR (c.verification_level = 'mx_present' AND c.source_evidence_id IS NOT NULL)))`,
      );
    } else if (filters.contactQuality === 'phone_only') {
      conditions.push(
        `EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = b.id AND c.suppressed = 0 AND c.type IN ('phone', 'whatsapp') AND c.verification_level != 'invalid') AND NOT EXISTS (SELECT 1 FROM contact_point c2 WHERE c2.business_id = b.id AND c2.suppressed = 0 AND c2.type = 'email' AND (c2.verification_level IN ('human_confirmed', 'published_on_official_site') OR (c2.verification_level = 'mx_present' AND c2.source_evidence_id IS NOT NULL)))`,
      );
    } else if (filters.contactQuality === 'social_only') {
      conditions.push(
        `EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = b.id AND c.suppressed = 0 AND c.type = 'social' AND c.verification_level != 'invalid')`,
      );
    } else if (filters.contactQuality === 'none') {
      conditions.push(
        `NOT EXISTS (SELECT 1 FROM contact_point c WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid')`,
      );
    }
  }
  if (filters.opportunityOrService?.trim()) {
    const term = filters.opportunityOrService.trim();
    conditions.push(
      `EXISTS (
         SELECT 1 FROM opportunity o
         LEFT JOIN service s ON s.id = o.service_id
         WHERE o.business_id = b.id AND o.status = 'active'
           AND (o.code = ? OR s.code = ? OR LOWER(o.title) LIKE ?)
       )`,
    );
    params.push(term, term, `%${term.toLowerCase()}%`);
  }
  if (filters.minScore !== undefined) {
    conditions.push(
      `COALESCE((SELECT sc.total FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 ORDER BY sc.computed_at DESC LIMIT 1), -1) >= ?`,
    );
    params.push(filters.minScore);
  }
  if (filters.maxScore !== undefined) {
    conditions.push(
      `EXISTS (SELECT 1 FROM score sc WHERE sc.business_id = b.id AND sc.is_current = 1 AND sc.total <= ?)`,
    );
    params.push(filters.maxScore);
  }
  if (filters.search?.trim()) {
    const term = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      `(LOWER(b.display_name) LIKE ? OR LOWER(COALESCE(b.city, '')) LIKE ? OR LOWER(COALESCE(b.registrable_domain, '')) LIKE ?)`,
    );
    params.push(term, term, term);
  }

  return {
    campaignIdParam,
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

export class ExportRepository {
  constructor(private readonly db: SqliteDatabase) {}

  countMatchingProspects(input: {
    mode: 'filtered' | 'selected';
    filters?: Partial<ListProspectsInput>;
    selectedBusinessIds?: readonly string[];
  }): number {
    const parsedFilters = ListProspectsInputSchema.parse(input.filters ?? {});
    if (input.mode === 'selected' && (!input.selectedBusinessIds || input.selectedBusinessIds.length === 0)) {
      return 0;
    }
    const { whereSql, params } = buildFilterConditions(
      parsedFilters,
      input.mode === 'selected' ? input.selectedBusinessIds : undefined,
    );
    const row = this.db
      .prepare<Array<string | number>, { cnt: number }>(`SELECT COUNT(*) AS cnt FROM business b ${whereSql}`)
      .get(...params);
    return row?.cnt ?? 0;
  }

  fetchProspectBatch(input: {
    mode: 'filtered' | 'selected';
    filters?: Partial<ListProspectsInput>;
    selectedBusinessIds?: readonly string[];
    limit: number;
    offset: number;
  }): {
    prospects: ExportProspectRow[];
    contacts: ExportContactRow[];
    scoreComponents: ExportScoreComponentRow[];
    activities: ExportActivityRow[];
  } {
    const parsedFilters = ListProspectsInputSchema.parse(input.filters ?? {});
    if (input.mode === 'selected' && (!input.selectedBusinessIds || input.selectedBusinessIds.length === 0)) {
      return { prospects: [], contacts: [], scoreComponents: [], activities: [] };
    }
    const { campaignIdParam, whereSql, params } = buildFilterConditions(
      parsedFilters,
      input.mode === 'selected' ? input.selectedBusinessIds : undefined,
    );

    const scoreWhere = campaignIdParam
      ? 'sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1'
      : 'sc.business_id = b.id AND sc.is_current = 1';
    const scoreSelectParams = campaignIdParam
      ? [campaignIdParam, campaignIdParam, campaignIdParam]
      : [];

    const sql = `
      SELECT
        b.id,
        b.display_name,
        b.category_code,
        b.city,
        b.state,
        b.country_code,
        b.status,
        b.lost_reason,
        b.created_at,
        b.updated_at,
        (SELECT COALESCE(w.final_url, w.url) FROM website w
         WHERE w.business_id = b.id ORDER BY w.ownership_score DESC, w.updated_at DESC LIMIT 1) AS website_url,
        (SELECT w.classification FROM website w
         WHERE w.business_id = b.id ORDER BY w.ownership_score DESC, w.updated_at DESC LIMIT 1) AS website_classification,
        (SELECT c.value_norm FROM contact_point c
         WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
         ORDER BY c.is_primary DESC, c.updated_at DESC LIMIT 1) AS best_contact_value,
        (SELECT c.type FROM contact_point c
         WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
         ORDER BY c.is_primary DESC, c.updated_at DESC LIMIT 1) AS best_contact_type,
        (SELECT c.verification_level FROM contact_point c
         WHERE c.business_id = b.id AND c.suppressed = 0 AND c.verification_level != 'invalid'
         ORDER BY c.is_primary DESC, c.updated_at DESC LIMIT 1) AS best_contact_verification,
        (SELECT o.title FROM opportunity o
         WHERE o.business_id = b.id AND o.status = 'active'
         ORDER BY CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC, o.updated_at DESC LIMIT 1) AS top_opp_title,
        (SELECT o.confidence FROM opportunity o
         WHERE o.business_id = b.id AND o.status = 'active'
         ORDER BY CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC, o.updated_at DESC LIMIT 1) AS top_opp_confidence,
        (SELECT sc.displayed_total FROM score sc WHERE ${scoreWhere} ORDER BY sc.computed_at DESC LIMIT 1) AS score_displayed,
        (SELECT sc.weights_version FROM score sc WHERE ${scoreWhere} ORDER BY sc.computed_at DESC LIMIT 1) AS score_weights_version,
        (SELECT sc.components_json FROM score sc WHERE ${scoreWhere} ORDER BY sc.computed_at DESC LIMIT 1) AS score_components_json
      FROM business b
      ${whereSql}
      ORDER BY b.created_at DESC, b.id ASC
      LIMIT ? OFFSET ?`;

    const rows = this.db
      .prepare<Array<string | number>, ExportProspectDbRow>(sql)
      .all(...scoreSelectParams, ...params, input.limit, input.offset);

    if (rows.length === 0) {
      return { prospects: [], contacts: [], scoreComponents: [], activities: [] };
    }

    const bizIds = rows.map((r) => r.id);
    const placeholders = bizIds.map(() => '?').join(',');

    // Actual stored source provenance & licence attribution (never invented)
    const sourceRows = this.db
      .prepare<string[], SourceAttributionRow>(
        `SELECT bsl.business_id, s.code AS source_code, rr.source_ref,
                s.licence AS source_licence, rr.record_licence
         FROM business_source_link bsl
         JOIN raw_record rr ON rr.id = bsl.raw_record_id
         JOIN source s ON s.id = rr.source_id
         WHERE bsl.business_id IN (${placeholders})
         ORDER BY bsl.created_at ASC`,
      )
      .all(...bizIds);

    const sourcesByBiz = new Map<string, string[]>();
    for (const s of sourceRows) {
      const licence = s.record_licence ?? s.source_licence;
      const label = `${s.source_code}:${s.source_ref} (${licence})`;
      const arr = sourcesByBiz.get(s.business_id) ?? [];
      if (!arr.includes(label)) {
        arr.push(label);
      }
      sourcesByBiz.set(s.business_id, arr);
    }

    const scoreComponents: ExportScoreComponentRow[] = [];
    const prospects: ExportProspectRow[] = rows.map((r) => {
      let summaryReason: string | null = null;
      if (r.score_displayed !== null && r.score_weights_version && r.score_components_json) {
        try {
          const parsedComps = JSON.parse(r.score_components_json) as ScoreComponentItem[];
          summaryReason = buildLeadScoreSummaryText(
            r.score_displayed,
            r.score_weights_version,
            parsedComps,
          );
          for (const comp of parsedComps) {
            scoreComponents.push({
              businessId: r.id,
              businessName: r.display_name,
              totalDisplayedScore: r.score_displayed,
              weightsVersion: r.score_weights_version,
              dimensionKey: comp.key,
              dimensionLabel: comp.label,
              normalizedValue: comp.normalizedValue,
              weight: comp.weight,
              contribution: comp.contribution,
              reason: comp.reason,
              supportingRef: comp.supportingRef,
            });
          }
        } catch {
          summaryReason = null;
        }
      }

      const attrList = sourcesByBiz.get(r.id);
      return {
        businessId: r.id,
        displayName: r.display_name,
        categoryCode: r.category_code,
        city: r.city,
        state: r.state,
        countryCode: r.country_code,
        crmStage: normalizeCrmStage(r.status),
        lostReason: r.lost_reason,
        websiteUrl: r.website_url,
        websiteClassification: r.website_classification,
        bestContactValue: r.best_contact_value,
        bestContactType: r.best_contact_type,
        bestContactVerification: r.best_contact_verification,
        topOpportunityTitle: r.top_opp_title,
        topOpportunityConfidence: r.top_opp_confidence,
        scoreDisplayed: r.score_displayed,
        scoreWeightsVersion: r.score_weights_version,
        scoreSummaryReason: summaryReason,
        sourcesAttribution: attrList && attrList.length > 0 ? attrList.join(' ; ') : '',
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });

    const contactRows = this.db
      .prepare<string[], ExportContactDbRow>(
        `SELECT cp.business_id, b.display_name AS business_name, cp.type, cp.value,
                cp.verification_level, cp.is_primary, cp.suppressed, cp.source_evidence_id,
                ev.url AS evidence_url, ev.kind AS evidence_kind
         FROM contact_point cp
         JOIN business b ON b.id = cp.business_id
         LEFT JOIN evidence ev ON ev.id = cp.source_evidence_id
         WHERE cp.business_id IN (${placeholders})
         ORDER BY cp.business_id ASC, cp.is_primary DESC`,
      )
      .all(...bizIds);

    const contacts: ExportContactRow[] = contactRows.map((c) => ({
      businessId: c.business_id,
      businessName: c.business_name,
      contactType: c.type,
      value: c.value,
      verificationLevel: c.verification_level,
      isPrimary: c.is_primary === 1,
      suppressed: c.suppressed === 1,
      sourceEvidenceId: c.source_evidence_id,
      sourceEvidenceUrl: c.evidence_url,
      sourceEvidenceKind: c.evidence_kind,
    }));

    const activityRows = this.db
      .prepare<string[], ExportActivityDbRow>(
        `SELECT a.business_id, b.display_name AS business_name,
                a.actor_type, a.type, a.title, a.body, a.created_at
         FROM activity a
         JOIN business b ON b.id = a.business_id
         WHERE a.business_id IN (${placeholders})
         ORDER BY a.created_at ASC, a.id ASC`,
      )
      .all(...bizIds);

    const activities: ExportActivityRow[] = activityRows.map((a) => ({
      businessId: a.business_id,
      businessName: a.business_name,
      actorType: a.actor_type,
      type: a.type,
      title: a.title,
      body: a.body,
      createdAt: a.created_at,
    }));

    return {
      prospects,
      contacts,
      scoreComponents,
      activities,
    };
  }
}
