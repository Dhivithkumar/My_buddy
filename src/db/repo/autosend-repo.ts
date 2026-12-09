import {
  computeAutoSendPolicyHash,
  type AutoSendPolicySnapshot,
} from '../../core/outreach/autosend-policy';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { SqliteDatabase } from '../client';

export interface AutoSendAuthorizationRecord {
  id: string;
  campaignId: string;
  enabled: boolean;
  suspendedReason: string | null;
  policySnapshot: AutoSendPolicySnapshot;
  policySnapshotHash: string;
  testBatchRequiredCount: number;
  testBatchReviewedCount: number;
  testBatchApproved: boolean;
  authorizedByHumanAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutoSendExecutionLogRecord {
  id: string;
  authorizationId: string;
  campaignId: string;
  businessId: string;
  businessName?: string;
  draftId: string | null;
  sequenceStep: number;
  decision: 'sent' | 'queued_window' | 'held_manual' | 'skipped' | 'suspended';
  reason: string;
  executedAt: string;
}

interface AuthRow {
  id: string;
  campaign_id: string;
  enabled: number;
  suspended_reason: string | null;
  policy_snapshot_json: string;
  policy_snapshot_hash: string;
  test_batch_required_count: number;
  test_batch_reviewed_count: number;
  test_batch_approved: number;
  authorized_by_human_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LogRow {
  id: string;
  authorization_id: string;
  campaign_id: string;
  business_id: string;
  business_name?: string;
  draft_id: string | null;
  sequence_step: number;
  decision: AutoSendExecutionLogRecord['decision'];
  reason: string;
  executed_at: string;
}

function mapAuthRow(row: AuthRow): AutoSendAuthorizationRecord {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    enabled: row.enabled === 1,
    suspendedReason: row.suspended_reason,
    policySnapshot: JSON.parse(row.policy_snapshot_json) as AutoSendPolicySnapshot,
    policySnapshotHash: row.policy_snapshot_hash,
    testBatchRequiredCount: row.test_batch_required_count,
    testBatchReviewedCount: row.test_batch_reviewed_count,
    testBatchApproved: row.test_batch_approved === 1,
    authorizedByHumanAt: row.authorized_by_human_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class AutoSendRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByCampaign(campaignId: string): AutoSendAuthorizationRecord | null {
    const row = this.db
      .prepare<[string], AuthRow>('SELECT * FROM auto_send_authorization WHERE campaign_id = ?')
      .get(campaignId);
    return row ? mapAuthRow(row) : null;
  }

  listEnabled(): AutoSendAuthorizationRecord[] {
    const rows = this.db
      .prepare<[], AuthRow>(
        'SELECT * FROM auto_send_authorization WHERE enabled = 1 ORDER BY updated_at ASC',
      )
      .all();
    return rows.map(mapAuthRow);
  }

  authorizeCampaign(input: {
    snapshot: AutoSendPolicySnapshot;
    testBatchRequiredCount?: number;
    testBatchReviewedCount: number;
    testBatchApproved: boolean;
    enabled: boolean;
  }): AutoSendAuthorizationRecord {
    const now = nowIsoUtc();
    const required = Math.max(1, Math.min(10, input.testBatchRequiredCount ?? 3));
    const reviewed = Math.max(0, Math.floor(input.testBatchReviewedCount));
    const batchOk = Boolean(input.testBatchApproved && reviewed >= required);
    if (input.enabled && !batchOk) {
      throw new Error(
        `Review and approve at least ${required} test batch email(s) before enabling Mode 3 Auto-Send.`,
      );
    }

    const hash = computeAutoSendPolicyHash(input.snapshot);
    const existing = this.getByCampaign(input.snapshot.campaignId);
    const id = existing?.id ?? newUlid();

    this.db
      .prepare(
        `INSERT INTO auto_send_authorization (
          id, campaign_id, enabled, suspended_reason, policy_snapshot_json, policy_snapshot_hash,
          test_batch_required_count, test_batch_reviewed_count, test_batch_approved,
          authorized_by_human_at, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(campaign_id) DO UPDATE SET
          enabled = excluded.enabled,
          suspended_reason = NULL,
          policy_snapshot_json = excluded.policy_snapshot_json,
          policy_snapshot_hash = excluded.policy_snapshot_hash,
          test_batch_required_count = excluded.test_batch_required_count,
          test_batch_reviewed_count = excluded.test_batch_reviewed_count,
          test_batch_approved = excluded.test_batch_approved,
          authorized_by_human_at = excluded.authorized_by_human_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.snapshot.campaignId,
        input.enabled ? 1 : 0,
        JSON.stringify(input.snapshot),
        hash,
        required,
        reviewed,
        batchOk ? 1 : 0,
        now,
        existing?.createdAt ?? now,
        now,
      );

    return this.getByCampaign(input.snapshot.campaignId)!;
  }

  suspendAuthorization(campaignId: string, reason: string): AutoSendAuthorizationRecord | null {
    const existing = this.getByCampaign(campaignId);
    if (!existing) return null;
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE auto_send_authorization
         SET enabled = 0, suspended_reason = ?, updated_at = ?
         WHERE campaign_id = ?`,
      )
      .run(reason, now, campaignId);

    this.appendLog({
      authorizationId: existing.id,
      campaignId,
      businessId: 'campaign_policy',
      decision: 'suspended',
      reason,
      sequenceStep: 0,
    });

    return this.getByCampaign(campaignId);
  }

  appendLog(input: {
    authorizationId: string;
    campaignId: string;
    businessId: string;
    draftId?: string | null;
    sequenceStep?: number;
    decision: AutoSendExecutionLogRecord['decision'];
    reason: string;
  }): AutoSendExecutionLogRecord {
    const id = newUlid();
    const now = nowIsoUtc();
    this.db
      .prepare(
        `INSERT INTO auto_send_execution_log (
          id, authorization_id, campaign_id, business_id, draft_id, sequence_step, decision, reason, executed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.authorizationId,
        input.campaignId,
        input.businessId,
        input.draftId ?? null,
        input.sequenceStep ?? 1,
        input.decision,
        input.reason,
        now,
      );

    return {
      id,
      authorizationId: input.authorizationId,
      campaignId: input.campaignId,
      businessId: input.businessId,
      draftId: input.draftId ?? null,
      sequenceStep: input.sequenceStep ?? 1,
      decision: input.decision,
      reason: input.reason,
      executedAt: now,
    };
  }

  listLogs(campaignId?: string, limit = 50): AutoSendExecutionLogRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const rows = campaignId
      ? this.db
          .prepare<[string, number], LogRow>(
            `SELECT l.*, b.display_name AS business_name
             FROM auto_send_execution_log l
             LEFT JOIN business b ON b.id = l.business_id
             WHERE l.campaign_id = ?
             ORDER BY l.executed_at DESC
             LIMIT ?`,
          )
          .all(campaignId, safeLimit)
      : this.db
          .prepare<[number], LogRow>(
            `SELECT l.*, b.display_name AS business_name
             FROM auto_send_execution_log l
             LEFT JOIN business b ON b.id = l.business_id
             ORDER BY l.executed_at DESC
             LIMIT ?`,
          )
          .all(safeLimit);

    return rows.map((r) => ({
      id: r.id,
      authorizationId: r.authorization_id,
      campaignId: r.campaign_id,
      businessId: r.business_id,
      ...(r.business_name ? { businessName: r.business_name } : {}),
      draftId: r.draft_id,
      sequenceStep: r.sequence_step,
      decision: r.decision,
      reason: r.reason,
      executedAt: r.executed_at,
    }));
  }
}
