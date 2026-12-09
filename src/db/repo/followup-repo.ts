import { newUlid, nowIsoUtc } from '../../core/ids';
import {
  computeFollowUpSequenceHash,
  type FollowUpStepDefinition,
} from '../../core/outreach/followup-engine';
import type { SqliteDatabase } from '../client';

export interface FollowUpSequenceRecord {
  id: string;
  campaignId: string;
  name: string;
  steps: FollowUpStepDefinition[];
  approvedHash: string;
  approvedByHumanAt: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FollowUpEnrollmentRecord {
  id: string;
  sequenceId: string;
  businessId: string;
  campaignId: string;
  currentStep: number;
  nextSendAt: string | null;
  status:
    | 'active'
    | 'paused'
    | 'completed'
    | 'stopped_reply'
    | 'stopped_unsubscribe'
    | 'stopped_dnc'
    | 'stopped_pause';
  lastSentDraftId: string | null;
  stoppedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SequenceRow {
  id: string;
  campaign_id: string;
  name: string;
  steps_json: string;
  approved_hash: string;
  approved_by_human_at: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}

interface EnrollmentRow {
  id: string;
  sequence_id: string;
  business_id: string;
  campaign_id: string;
  current_step: number;
  next_send_at: string | null;
  status: FollowUpEnrollmentRecord['status'];
  last_sent_draft_id: string | null;
  stopped_reason: string | null;
  created_at: string;
  updated_at: string;
}

function mapSeqRow(row: SequenceRow): FollowUpSequenceRecord {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    name: row.name,
    steps: JSON.parse(row.steps_json) as FollowUpStepDefinition[],
    approvedHash: row.approved_hash,
    approvedByHumanAt: row.approved_by_human_at,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEnrollRow(row: EnrollmentRow): FollowUpEnrollmentRecord {
  return {
    id: row.id,
    sequenceId: row.sequence_id,
    businessId: row.business_id,
    campaignId: row.campaign_id,
    currentStep: row.current_step,
    nextSendAt: row.next_send_at,
    status: row.status,
    lastSentDraftId: row.last_sent_draft_id,
    stoppedReason: row.stopped_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class FollowUpRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getSequenceForCampaign(campaignId: string): FollowUpSequenceRecord | null {
    const row = this.db
      .prepare<[string], SequenceRow>('SELECT * FROM followup_sequence WHERE campaign_id = ?')
      .get(campaignId);
    return row ? mapSeqRow(row) : null;
  }

  saveAndApproveSequence(input: {
    campaignId: string;
    name: string;
    steps: readonly FollowUpStepDefinition[];
    active: boolean;
  }): FollowUpSequenceRecord {
    const now = nowIsoUtc();
    const existing = this.getSequenceForCampaign(input.campaignId);
    const id = existing?.id ?? newUlid();
    const hash = computeFollowUpSequenceHash(input.steps);

    this.db
      .prepare(
        `INSERT INTO followup_sequence (
          id, campaign_id, name, steps_json, approved_hash, approved_by_human_at, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(campaign_id) DO UPDATE SET
          name = excluded.name,
          steps_json = excluded.steps_json,
          approved_hash = excluded.approved_hash,
          approved_by_human_at = excluded.approved_by_human_at,
          active = excluded.active,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.campaignId,
        input.name,
        JSON.stringify(input.steps),
        hash,
        now,
        input.active ? 1 : 0,
        existing?.createdAt ?? now,
        now,
      );

    return this.getSequenceForCampaign(input.campaignId)!;
  }

  enrollBusiness(input: {
    sequenceId: string;
    businessId: string;
    campaignId: string;
    lastSentDraftId: string | null;
    nextSendAt: string;
  }): FollowUpEnrollmentRecord {
    const now = nowIsoUtc();
    const existing = this.db
      .prepare<[string, string], EnrollmentRow>(
        'SELECT * FROM followup_enrollment WHERE sequence_id = ? AND business_id = ?',
      )
      .get(input.sequenceId, input.businessId);
    if (existing) {
      return mapEnrollRow(existing);
    }

    const id = newUlid();
    this.db
      .prepare(
        `INSERT INTO followup_enrollment (
          id, sequence_id, business_id, campaign_id, current_step, next_send_at, status,
          last_sent_draft_id, stopped_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, ?, 'active', ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.sequenceId,
        input.businessId,
        input.campaignId,
        input.nextSendAt,
        input.lastSentDraftId,
        now,
        now,
      );

    return mapEnrollRow(
      this.db.prepare<[string], EnrollmentRow>('SELECT * FROM followup_enrollment WHERE id = ?').get(id)!,
    );
  }

  listEnrollmentsForCampaign(campaignId: string): FollowUpEnrollmentRecord[] {
    const rows = this.db
      .prepare<[string], EnrollmentRow>(
        'SELECT * FROM followup_enrollment WHERE campaign_id = ? ORDER BY updated_at DESC',
      )
      .all(campaignId);
    return rows.map(mapEnrollRow);
  }

  stopActiveEnrollmentsForBusiness(
    businessId: string,
    status: 'stopped_reply' | 'stopped_unsubscribe' | 'stopped_dnc' | 'stopped_pause',
    reason: string,
  ): number {
    const now = nowIsoUtc();
    const info = this.db
      .prepare(
        `UPDATE followup_enrollment
         SET status = ?, stopped_reason = ?, updated_at = ?
         WHERE business_id = ? AND status = 'active'`,
      )
      .run(status, reason, now, businessId);
    return info.changes;
  }

  advanceOrFinishEnrollment(input: {
    enrollmentId: string;
    status: FollowUpEnrollmentRecord['status'];
    currentStep?: number;
    nextSendAt?: string | null;
    lastSentDraftId?: string | null;
    stoppedReason?: string | null;
  }): void {
    const now = nowIsoUtc();
    this.db
      .prepare(
        `UPDATE followup_enrollment
         SET status = ?,
             current_step = COALESCE(?, current_step),
             next_send_at = ?,
             last_sent_draft_id = COALESCE(?, last_sent_draft_id),
             stopped_reason = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.status,
        input.currentStep ?? null,
        input.nextSendAt ?? null,
        input.lastSentDraftId ?? null,
        input.stoppedReason ?? null,
        now,
        input.enrollmentId,
      );
  }
}
