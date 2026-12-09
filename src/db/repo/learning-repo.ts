import { isPositiveReplyOutcome } from '../../core/crm';
import {
  analyzeLearningOpportunities,
  extractComponentNormalizedMap,
  getWeightsForVersion,
  validateWeightsConfig,
  WEIGHTS_V1,
  type LearningAnalysisOutput,
  type LearningSendObservation,
  type ScoringWeightsConfig,
} from '../../core/scoring';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  LearningSummaryDto,
  ManualReplyOutcome,
  ScoringWeightsVersionRecord,
  WeightSuggestionRecord,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';

interface WeightsVersionRow {
  version: string;
  weights_json: string;
  source: 'system_default' | 'learning_approved';
  suggestion_id: string | null;
  approved_by_human: number;
  approved_at: string | null;
  created_at: string;
}

interface SuggestionRow {
  id: string;
  base_weights_version: string;
  dimension_key: WeightSuggestionRecord['dimensionKey'];
  scope_label: string;
  current_weight: number;
  suggested_weight: number;
  proposed_weights_json: string;
  sample_size: number;
  reply_count: number;
  reply_rate: number;
  baseline_reply_rate: number;
  reason_text: string;
  uncertainty_text: string;
  status: 'pending' | 'accepted' | 'rejected' | 'superseded';
  decided_weights_version: string | null;
  decided_at: string | null;
  created_at: string;
}

function parseWeightsJson(raw: string): ScoringWeightsConfig {
  try {
    const parsed = JSON.parse(raw) as ScoringWeightsConfig;
    validateWeightsConfig(parsed);
    return parsed;
  } catch {
    return WEIGHTS_V1;
  }
}

function mapVersionRow(row: WeightsVersionRow): ScoringWeightsVersionRecord {
  return {
    version: row.version,
    weights: parseWeightsJson(row.weights_json),
    source: row.source,
    suggestionId: row.suggestion_id,
    approvedByHuman: row.approved_by_human === 1,
    approvedAt: row.approved_at,
    createdAt: row.created_at,
  };
}

function mapSuggestionRow(row: SuggestionRow): WeightSuggestionRecord {
  return {
    id: row.id,
    baseWeightsVersion: row.base_weights_version,
    dimensionKey: row.dimension_key,
    scopeLabel: row.scope_label,
    currentWeight: row.current_weight,
    suggestedWeight: row.suggested_weight,
    proposedWeights: parseWeightsJson(row.proposed_weights_json),
    sampleSize: row.sample_size,
    replyCount: row.reply_count,
    replyRate: row.reply_rate,
    baselineReplyRate: row.baseline_reply_rate,
    reasonText: row.reason_text,
    uncertaintyText: row.uncertainty_text,
    status: row.status,
    decidedWeightsVersion: row.decided_weights_version,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

export class LearningRepository {
  private readonly auditRepo: AuditRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
  }

  getActiveWeightsConfig(): ScoringWeightsConfig {
    const row = this.db
      .prepare<[], WeightsVersionRow>(
        `SELECT * FROM scoring_weights_version
         WHERE approved_by_human = 1
         ORDER BY COALESCE(approved_at, created_at) DESC, created_at DESC
         LIMIT 1`,
      )
      .get();
    if (!row) {
      return getWeightsForVersion('v1');
    }
    return parseWeightsJson(row.weights_json);
  }

  getWeightsForStoredVersion(version: string): ScoringWeightsConfig {
    const row = this.db
      .prepare<[string], WeightsVersionRow>(
        'SELECT * FROM scoring_weights_version WHERE version = ?',
      )
      .get(version);
    if (!row) {
      return getWeightsForVersion(version);
    }
    return parseWeightsJson(row.weights_json);
  }

  listWeightVersions(): ScoringWeightsVersionRecord[] {
    const rows = this.db
      .prepare<[], WeightsVersionRow>(
        'SELECT * FROM scoring_weights_version ORDER BY created_at DESC',
      )
      .all();
    return rows.map(mapVersionRow);
  }

  listSuggestions(): WeightSuggestionRecord[] {
    const rows = this.db
      .prepare<[], SuggestionRow>(
        'SELECT * FROM weight_suggestion ORDER BY created_at DESC LIMIT 50',
      )
      .all();
    return rows.map(mapSuggestionRow);
  }

  getSummary(campaignId?: string | null): LearningSummaryDto {
    const activeWeights = this.getActiveWeightsConfig();
    const versions = this.listWeightVersions();
    const activeVersionRecord: ScoringWeightsVersionRecord =
      versions.find((v) => v.version === activeWeights.version) ?? {
        version: activeWeights.version,
        weights: activeWeights,
        source: 'system_default',
        suggestionId: null,
        approvedByHuman: true,
        approvedAt: null,
        createdAt: new Date(0).toISOString(),
      };
    const observations = this.collectObservations(campaignId);
    const analysis = analyzeLearningOpportunities({
      observations,
      currentWeights: activeWeights,
      nextVersionName: this.getNextWeightsVersionName(),
    });
    return {
      ready: analysis.ready,
      totalSends: analysis.totalSends,
      requiredSends: analysis.requiredSends,
      totalReplies: analysis.totalReplies,
      baselineReplyRate: analysis.baselineReplyRate,
      statusMessage: analysis.statusMessage,
      activeWeights: activeVersionRecord,
      versions,
      byCategory: analysis.byCategory,
      byAngle: analysis.byAngle,
      suggestions: this.listSuggestions(),
    };
  }

  getNextWeightsVersionName(): string {
    const rows = this.db
      .prepare<[], { version: string }>('SELECT version FROM scoring_weights_version')
      .all();
    let maxNum = 1;
    for (const r of rows) {
      const m = /^v(\d+)$/i.exec(r.version.trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxNum) {
          maxNum = n;
        }
      }
    }
    return `v${maxNum + 1}`;
  }

  collectObservations(campaignId?: string | null): LearningSendObservation[] {
    const cleanCampaignId = campaignId?.trim() || null;
    const sql = cleanCampaignId
      ? `SELECT
           m.id AS message_id,
           m.business_id,
           b.category_code,
           o.angle AS outreach_angle,
           r.outcome AS reply_outcome,
           (
             SELECT sc.components_json
             FROM score sc
             WHERE sc.business_id = b.id AND sc.is_current = 1
             ORDER BY sc.computed_at DESC LIMIT 1
           ) AS components_json
         FROM message m
         JOIN business b ON b.id = m.business_id
         JOIN draft d ON d.id = m.draft_id
         LEFT JOIN opportunity o ON o.id = d.opportunity_id
         LEFT JOIN reply r ON r.outbound_message_id = m.id AND r.status = 'active'
         WHERE m.direction = 'out'
           AND b.merged_into_id IS NULL
           AND EXISTS (
             SELECT 1 FROM campaign_business cb WHERE cb.business_id = b.id AND cb.campaign_id = ?
           )`
      : `SELECT
           m.id AS message_id,
           m.business_id,
           b.category_code,
           o.angle AS outreach_angle,
           r.outcome AS reply_outcome,
           (
             SELECT sc.components_json
             FROM score sc
             WHERE sc.business_id = b.id AND sc.is_current = 1
             ORDER BY sc.computed_at DESC LIMIT 1
           ) AS components_json
         FROM message m
         JOIN business b ON b.id = m.business_id
         JOIN draft d ON d.id = m.draft_id
         LEFT JOIN opportunity o ON o.id = d.opportunity_id
         LEFT JOIN reply r ON r.outbound_message_id = m.id AND r.status = 'active'
         WHERE m.direction = 'out'
           AND b.merged_into_id IS NULL`;

    const rows = (
      cleanCampaignId
        ? this.db.prepare<[string], {
            message_id: string;
            business_id: string;
            category_code: string;
            outreach_angle: string | null;
            reply_outcome: ManualReplyOutcome | null;
            components_json: string | null;
          }>(sql).all(cleanCampaignId)
        : this.db.prepare<[], {
            message_id: string;
            business_id: string;
            category_code: string;
            outreach_angle: string | null;
            reply_outcome: ManualReplyOutcome | null;
            components_json: string | null;
          }>(sql).all()
    );

    return rows.map((row) => ({
      messageId: row.message_id,
      businessId: row.business_id,
      categoryCode: row.category_code,
      outreachAngle: row.outreach_angle,
      replied: row.reply_outcome !== null,
      positiveReply: row.reply_outcome !== null && isPositiveReplyOutcome(row.reply_outcome),
      componentNormalizedValues: row.components_json
        ? extractComponentNormalizedMap(row.components_json)
        : {},
    }));
  }

  runAnalysisAndPersist(campaignId?: string | null): LearningAnalysisOutput & {
    savedSuggestions: WeightSuggestionRecord[];
  } {
    const activeWeights = this.getActiveWeightsConfig();
    const nextVersion = this.getNextWeightsVersionName();
    const observations = this.collectObservations(campaignId);
    const analysis = analyzeLearningOpportunities({
      observations,
      currentWeights: activeWeights,
      nextVersionName: nextVersion,
    });

    const savedSuggestions: WeightSuggestionRecord[] = [];
    const now = nowIsoUtc();

    const tx = this.db.transaction(() => {
      if (analysis.suggestions.length > 0) {
        this.db
          .prepare(
            `UPDATE weight_suggestion SET status = 'superseded', decided_at = ?
             WHERE status = 'pending'`,
          )
          .run(now);

        for (const s of analysis.suggestions) {
          const id = newUlid();
          this.db
            .prepare(
              `INSERT INTO weight_suggestion (
                 id, base_weights_version, dimension_key, scope_label,
                 current_weight, suggested_weight, proposed_weights_json,
                 sample_size, reply_count, reply_rate, baseline_reply_rate,
                 reason_text, uncertainty_text, status, decided_weights_version, decided_at, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
            )
            .run(
              id,
              activeWeights.version,
              s.dimensionKey,
              s.scopeLabel,
              s.currentWeight,
              s.suggestedWeight,
              JSON.stringify(s.proposedWeights),
              s.sampleSize,
              s.replyCount,
              s.replyRate,
              s.baselineReplyRate,
              s.reasonText,
              s.uncertaintyText,
              now,
            );
          const created = this.db
            .prepare<[string], SuggestionRow>('SELECT * FROM weight_suggestion WHERE id = ?')
            .get(id)!;
          savedSuggestions.push(mapSuggestionRow(created));
        }
      }

      this.auditRepo.record({
        actor: 'system',
        action: 'learning.analyzed',
        entity: 'weight_suggestion',
        entityId: savedSuggestions[0]?.id ?? activeWeights.version,
        after: {
          totalSends: analysis.totalSends,
          totalReplies: analysis.totalReplies,
          ready: analysis.ready,
          suggestionsCount: savedSuggestions.length,
        },
      });
    });

    tx();
    return {
      ...analysis,
      savedSuggestions,
    };
  }

  decideSuggestion(input: {
    suggestionId: string;
    decision: 'accept' | 'reject';
  }): {
    suggestion: WeightSuggestionRecord;
    activatedVersion: ScoringWeightsVersionRecord | null;
  } {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare<[string], SuggestionRow>('SELECT * FROM weight_suggestion WHERE id = ?')
        .get(input.suggestionId);
      if (!row) {
        throw new Error(`Weight suggestion not found: ${input.suggestionId}`);
      }
      if (row.status !== 'pending') {
        throw new Error(`Suggestion has already been decided (${row.status}).`);
      }

      const now = nowIsoUtc();
      if (input.decision === 'reject') {
        this.db
          .prepare(
            `UPDATE weight_suggestion SET status = 'rejected', decided_at = ? WHERE id = ?`,
          )
          .run(now, row.id);
        this.auditRepo.record({
          actor: 'human',
          action: 'learning.weights_rejected',
          entity: 'weight_suggestion',
          entityId: row.id,
          before: { status: row.status, baseVersion: row.base_weights_version },
          after: { status: 'rejected' },
        });
        const updated = this.db
          .prepare<[string], SuggestionRow>('SELECT * FROM weight_suggestion WHERE id = ?')
          .get(row.id)!;
        return { suggestion: mapSuggestionRow(updated), activatedVersion: null };
      }

      const proposed = parseWeightsJson(row.proposed_weights_json);
      const nextVersion = this.getNextWeightsVersionName();
      const normalizedProposed: ScoringWeightsConfig = {
        ...proposed,
        version: nextVersion,
      };
      validateWeightsConfig(normalizedProposed);

      this.db
        .prepare(
          `INSERT INTO scoring_weights_version (
             version, weights_json, source, suggestion_id, approved_by_human, approved_at, created_at
           ) VALUES (?, ?, 'learning_approved', ?, 1, ?, ?)`,
        )
        .run(nextVersion, JSON.stringify(normalizedProposed), row.id, now, now);

      this.db
        .prepare(
          `UPDATE weight_suggestion
           SET status = 'accepted', decided_weights_version = ?, decided_at = ?
           WHERE id = ?`,
        )
        .run(nextVersion, now, row.id);

      this.auditRepo.record({
        actor: 'human',
        action: 'learning.weights_accepted',
        entity: 'scoring_weights_version',
        entityId: nextVersion,
        before: { baseVersion: row.base_weights_version },
        after: {
          activatedVersion: nextVersion,
          suggestionId: row.id,
          weights: normalizedProposed,
        },
      });

      const updatedSuggestion = this.db
        .prepare<[string], SuggestionRow>('SELECT * FROM weight_suggestion WHERE id = ?')
        .get(row.id)!;
      const versionRow = this.db
        .prepare<[string], WeightsVersionRow>('SELECT * FROM scoring_weights_version WHERE version = ?')
        .get(nextVersion)!;

      return {
        suggestion: mapSuggestionRow(updatedSuggestion),
        activatedVersion: mapVersionRow(versionRow),
      };
    });

    return tx.immediate();
  }
}
