import {
  computeInsightsDashboard,
  normalizeCrmStage,
  type InsightsProspectInput,
  type SharedCrmStage,
} from '../../core/crm';
import type { InsightsDashboardDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';

interface InsightsBusinessRow {
  id: string;
  category_code: string;
  status: string;
  lost_reason: string | null;
  has_outbound_msg: number;
  has_active_reply: number;
  current_score_total: number | null;
  latest_outreach_angle: string | null;
}

interface StageHistoryAggRow {
  business_id: string;
  to_stage: SharedCrmStage;
}

export class InsightsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getDashboard(campaignId: string | null = null): InsightsDashboardDto {
    const cleanCampaignId = campaignId?.trim() || null;

    const bizQuery = cleanCampaignId
      ? `SELECT
           b.id,
           b.category_code,
           b.status,
           b.lost_reason,
           EXISTS (
             SELECT 1 FROM message m WHERE m.business_id = b.id AND m.direction = 'out'
           ) AS has_outbound_msg,
           EXISTS (
             SELECT 1 FROM reply r WHERE r.business_id = b.id AND r.status = 'active'
           ) AS has_active_reply,
           (
             SELECT sc.total FROM score sc
             WHERE sc.business_id = b.id AND sc.campaign_id = ? AND sc.is_current = 1
             ORDER BY sc.computed_at DESC LIMIT 1
           ) AS current_score_total,
           COALESCE(
             (SELECT o.angle FROM draft d
              JOIN opportunity o ON o.id = d.opportunity_id
              WHERE d.business_id = b.id AND d.status = 'SENT'
              ORDER BY d.updated_at DESC LIMIT 1),
             (SELECT o.angle FROM opportunity o
              WHERE o.business_id = b.id AND o.status = 'active'
              ORDER BY CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC, o.updated_at DESC LIMIT 1)
           ) AS latest_outreach_angle
         FROM business b
         WHERE b.merged_into_id IS NULL
           AND EXISTS (
             SELECT 1 FROM campaign_business cb WHERE cb.business_id = b.id AND cb.campaign_id = ?
           )`
      : `SELECT
           b.id,
           b.category_code,
           b.status,
           b.lost_reason,
           EXISTS (
             SELECT 1 FROM message m WHERE m.business_id = b.id AND m.direction = 'out'
           ) AS has_outbound_msg,
           EXISTS (
             SELECT 1 FROM reply r WHERE r.business_id = b.id AND r.status = 'active'
           ) AS has_active_reply,
           (
             SELECT sc.total FROM score sc
             WHERE sc.business_id = b.id AND sc.is_current = 1
             ORDER BY sc.computed_at DESC LIMIT 1
           ) AS current_score_total,
           COALESCE(
             (SELECT o.angle FROM draft d
              JOIN opportunity o ON o.id = d.opportunity_id
              WHERE d.business_id = b.id AND d.status = 'SENT'
              ORDER BY d.updated_at DESC LIMIT 1),
             (SELECT o.angle FROM opportunity o
              WHERE o.business_id = b.id AND o.status = 'active'
              ORDER BY CASE o.confidence WHEN 'high' THEN 1 WHEN 'med' THEN 2 ELSE 3 END ASC, o.updated_at DESC LIMIT 1)
           ) AS latest_outreach_angle
         FROM business b
         WHERE b.merged_into_id IS NULL`;

    const bizRows = cleanCampaignId
      ? this.db.prepare<[string, string], InsightsBusinessRow>(bizQuery).all(cleanCampaignId, cleanCampaignId)
      : this.db.prepare<[], InsightsBusinessRow>(bizQuery).all();

    const historyRows = cleanCampaignId
      ? this.db
          .prepare<[string], StageHistoryAggRow>(
            `SELECT h.business_id, h.to_stage
             FROM crm_stage_history h
             WHERE EXISTS (
               SELECT 1 FROM campaign_business cb WHERE cb.business_id = h.business_id AND cb.campaign_id = ?
             )`,
          )
          .all(cleanCampaignId)
      : this.db
          .prepare<[], StageHistoryAggRow>('SELECT business_id, to_stage FROM crm_stage_history')
          .all();

    const reachedByBiz = new Map<string, Set<SharedCrmStage>>();
    for (const h of historyRows) {
      const set = reachedByBiz.get(h.business_id) ?? new Set<SharedCrmStage>();
      set.add(h.to_stage);
      reachedByBiz.set(h.business_id, set);
    }

    const prospects: InsightsProspectInput[] = bizRows.map((row) => {
      const stages = reachedByBiz.get(row.id) ?? new Set<SharedCrmStage>();
      if (row.has_active_reply === 1) {
        stages.add('Replied');
      }
      return {
        businessId: row.id,
        categoryCode: row.category_code,
        currentStage: normalizeCrmStage(row.status),
        reachedStages: stages,
        hasConfirmedOutboundMessage: row.has_outbound_msg === 1,
        latestOutreachAngle: row.latest_outreach_angle,
        currentScoreTotal: row.current_score_total,
        lostReason: row.lost_reason,
      };
    });

    return computeInsightsDashboard(prospects, cleanCampaignId);
  }
}
