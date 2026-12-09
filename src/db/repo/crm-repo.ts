import {
  buildPhase5EventActivity,
  buildStageChangeActivity,
  buildUserNoteActivity,
  getPermittedNextStages,
  getSuggestedReopenStage,
  normalizeCrmStage,
  resolveAutoAdvanceTargetStage,
  validateCrmStageTransition,
  type CrmActivityRecord,
  type CrmStageHistoryRecord,
  type CrmStageTransitionSource,
  type SharedCrmStage,
} from '../../core/crm';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { CrmTimelineBundle } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';

interface BusinessStageRow {
  id: string;
  status: string;
  lost_reason: string | null;
  lost_at: string | null;
  merged_into_id: string | null;
}

interface StageHistoryRow {
  id: string;
  business_id: string;
  from_stage: SharedCrmStage | null;
  to_stage: SharedCrmStage;
  source: CrmStageTransitionSource;
  reason: string | null;
  created_at: string;
}

interface ActivityRow {
  id: string;
  business_id: string;
  actor_type: 'user' | 'system';
  type: CrmActivityRecord['type'];
  title: string;
  body: string | null;
  metadata_json: string;
  dedupe_key: string | null;
  created_at: string;
}

function mapHistoryRow(row: StageHistoryRow): CrmStageHistoryRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    fromStage: row.from_stage,
    toStage: row.to_stage,
    source: row.source,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

function mapActivityRow(row: ActivityRow): CrmActivityRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    actorType: row.actor_type,
    type: row.type,
    title: row.title,
    body: row.body,
    metadataJson: row.metadata_json,
    dedupeKey: row.dedupe_key,
    createdAt: row.created_at,
  };
}

export class CrmRepository {
  private readonly auditRepo: AuditRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
  }

  private getBusinessStageRow(businessId: string): BusinessStageRow {
    const row = this.db
      .prepare<[string], BusinessStageRow>(
        'SELECT id, status, lost_reason, lost_at, merged_into_id FROM business WHERE id = ?',
      )
      .get(businessId);
    if (!row || row.merged_into_id) {
      throw new Error(`Business not found or merged: ${businessId}`);
    }
    return row;
  }

  getStageHistory(businessId: string): CrmStageHistoryRecord[] {
    const rows = this.db
      .prepare<[string], StageHistoryRow>(
        `SELECT * FROM crm_stage_history
         WHERE business_id = ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(businessId);
    return rows.map(mapHistoryRow);
  }

  getTimeline(input: {
    businessId: string;
    limit?: number;
    offset?: number;
  }): CrmTimelineBundle {
    const biz = this.getBusinessStageRow(input.businessId);
    const currentStage = normalizeCrmStage(biz.status);
    const stageHistory = this.getStageHistory(biz.id);

    const limit = Math.max(1, Math.min(200, input.limit ?? 50));
    const offset = Math.max(0, input.offset ?? 0);

    const countRow = this.db
      .prepare<[string], { cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM activity WHERE business_id = ?',
      )
      .get(biz.id);

    const rows = this.db
      .prepare<[string, number, number], ActivityRow>(
        `SELECT * FROM activity
         WHERE business_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(biz.id, limit, offset);

    return {
      businessId: biz.id,
      currentStage,
      permittedNextStages: [...getPermittedNextStages(currentStage)],
      lostReason: biz.lost_reason,
      lostAt: biz.lost_at,
      stageHistory,
      activities: rows.map(mapActivityRow),
      totalActivities: countRow?.cnt ?? 0,
    };
  }

  insertActivityIdempotent(
    businessId: string,
    descriptor: {
      actorType: 'user' | 'system';
      type: CrmActivityRecord['type'];
      title: string;
      body: string | null;
      metadata: Record<string, unknown>;
      dedupeKey: string | null;
    },
    createdAtIso?: string,
  ): CrmActivityRecord {
    const now = createdAtIso ?? nowIsoUtc();
    if (descriptor.dedupeKey) {
      const existing = this.db
        .prepare<[string], ActivityRow>('SELECT * FROM activity WHERE dedupe_key = ?')
        .get(descriptor.dedupeKey);
      if (existing) {
        return mapActivityRow(existing);
      }
    }

    const id = newUlid();
    const metadataJson = JSON.stringify(descriptor.metadata);
    this.db
      .prepare(
        `INSERT INTO activity (id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        businessId,
        descriptor.actorType,
        descriptor.type,
        descriptor.title,
        descriptor.body,
        metadataJson,
        descriptor.dedupeKey,
        now,
      );

    return {
      id,
      businessId,
      actorType: descriptor.actorType,
      type: descriptor.type,
      title: descriptor.title,
      body: descriptor.body,
      metadataJson,
      dedupeKey: descriptor.dedupeKey,
      createdAt: now,
    };
  }

  addNote(input: { businessId: string; body: string }): CrmActivityRecord {
    this.getBusinessStageRow(input.businessId);
    const desc = buildUserNoteActivity(input.body);

    const tx = this.db.transaction(() => {
      const activity = this.insertActivityIdempotent(input.businessId, desc);
      this.auditRepo.record({
        actor: 'human',
        action: 'crm.note_added',
        entity: 'business',
        entityId: input.businessId,
        after: { activityId: activity.id },
      });
      return activity;
    });

    return tx.immediate();
  }

  transitionStage(input: {
    businessId: string;
    toStage: SharedCrmStage;
    source?: CrmStageTransitionSource;
    reason?: string | null;
  }): {
    fromStage: SharedCrmStage;
    toStage: SharedCrmStage;
    history: CrmStageHistoryRecord;
    activity: CrmActivityRecord;
  } {
    const tx = this.db.transaction(() => {
      const biz = this.getBusinessStageRow(input.businessId);
      const historyList = this.getStageHistory(biz.id);
      const fromStage = normalizeCrmStage(biz.status);
      const lastActiveBeforeLost =
        fromStage === 'Lost' ? getSuggestedReopenStage(historyList) : null;
      const requestedSource: CrmStageTransitionSource =
        input.source ?? (fromStage === 'Lost' ? 'system_reopen' : 'user_manual');

      const decision = validateCrmStageTransition({
        fromStageRaw: biz.status,
        toStage: input.toStage,
        source: requestedSource,
        reason: input.reason,
        lastActiveStageBeforeLost: lastActiveBeforeLost,
      });

      if (!decision.valid) {
        throw new Error(decision.error ?? 'Invalid CRM stage transition.');
      }

      const now = nowIsoUtc();
      const historyId = newUlid();
      const cleanReason = input.reason?.trim() || null;

      if (decision.isLost) {
        this.db
          .prepare(
            `UPDATE business
             SET status = ?,
                 crm_stage_updated_at = ?,
                 lost_reason = ?,
                 lost_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(decision.toStage, now, cleanReason, now, now, biz.id);
      } else if (decision.isReopen) {
        this.db
          .prepare(
            `UPDATE business
             SET status = ?,
                 crm_stage_updated_at = ?,
                 lost_reason = NULL,
                 lost_at = NULL,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(decision.toStage, now, now, biz.id);
      } else {
        this.db
          .prepare(
            `UPDATE business
             SET status = ?,
                 crm_stage_updated_at = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(decision.toStage, now, now, biz.id);
      }

      this.db
        .prepare(
          `INSERT INTO crm_stage_history (id, business_id, from_stage, to_stage, source, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          historyId,
          biz.id,
          decision.fromStage,
          decision.toStage,
          requestedSource,
          cleanReason,
          now,
        );

      const actDesc = buildStageChangeActivity({
        historyId,
        fromStage: decision.fromStage,
        toStage: decision.toStage,
        source: requestedSource,
        reason: cleanReason,
        isReopen: decision.isReopen,
      });

      const activity = this.insertActivityIdempotent(biz.id, actDesc, now);

      this.auditRepo.record({
        actor:
          requestedSource === 'user_manual' || requestedSource === 'system_reopen'
            ? 'human'
            : 'system',
        action: decision.isLost
          ? 'crm.marked_lost'
          : decision.isReopen
            ? 'crm.reopened'
            : 'crm.stage_changed',
        entity: 'business',
        entityId: biz.id,
        before: { status: decision.fromStage },
        after: { status: decision.toStage, reason: cleanReason, source: requestedSource },
      });

      return {
        fromStage: decision.fromStage,
        toStage: decision.toStage,
        history: {
          id: historyId,
          businessId: biz.id,
          fromStage: decision.fromStage,
          toStage: decision.toStage,
          source: requestedSource,
          reason: cleanReason,
          createdAt: now,
        },
        activity,
      };
    });

    return tx.immediate();
  }

  /**
   * Idempotent Phase 5 lifecycle integration hook:
   * - draft_generated -> records activity and advances Discovered/Qualified -> Drafted
   * - draft_approved  -> records activity without altering stage
   * - email_sent      -> called strictly after confirmed send; records activity and advances -> Sent
   */
  recordPhase5LifecycleEvent(
    businessId: string,
    event:
      | { kind: 'draft_generated'; draftId: string; subject: string; modelUsed: string }
      | { kind: 'draft_approved'; draftId: string; approvedAt: string; subject: string }
      | { kind: 'email_sent'; messageId: string; draftId: string; toAddress: string; gmailMessageId: string | null },
  ): void {
    const tx = this.db.transaction(() => {
      const biz = this.db
        .prepare<[string], BusinessStageRow>(
          'SELECT id, status, lost_reason, lost_at, merged_into_id FROM business WHERE id = ?',
        )
        .get(businessId);
      if (!biz || biz.merged_into_id) {
        return;
      }

      const actDesc = buildPhase5EventActivity(event);
      this.insertActivityIdempotent(businessId, actDesc);

      if (event.kind === 'draft_generated' || event.kind === 'email_sent') {
        const nextStage = resolveAutoAdvanceTargetStage(biz.status, event.kind);
        if (nextStage) {
          this.transitionStage({
            businessId,
            toStage: nextStage,
            source: event.kind === 'draft_generated' ? 'system_draft' : 'system_gmail_send',
            reason:
              event.kind === 'email_sent'
                ? `Confirmed Gmail send (${event.toAddress})`
                : `AI draft created (${event.draftId})`,
          });
        }
      }
    });

    tx.immediate();
  }
}
