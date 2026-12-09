import {
  formatReplyActivityBody,
  validateCrmStageTransition,
  validateManualReplyDate,
} from '../../core/crm';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type {
  ManualReplyOutcome,
  ReplyRecord,
  SentMessageForReplyDto,
} from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { AuditRepository } from './audit-repo';
import { SuppressionRepository } from './suppression-repo';

interface ReplyRow {
  id: string;
  business_id: string;
  outbound_message_id: string;
  outcome: ManualReplyOutcome;
  reply_date: string;
  notes: string | null;
  status: 'active' | 'corrected';
  corrected_from_id: string | null;
  superseded_by_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapReplyRow(row: ReplyRow): ReplyRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    outboundMessageId: row.outbound_message_id,
    outcome: row.outcome,
    replyDate: row.reply_date,
    notes: row.notes,
    status: row.status,
    correctedFromId: row.corrected_from_id,
    supersededById: row.superseded_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ReplyRepository {
  private readonly auditRepo: AuditRepository;
  private readonly suppressionRepo: SuppressionRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.auditRepo = new AuditRepository(db);
    this.suppressionRepo = new SuppressionRepository(db);
  }

  listRepliesForBusiness(businessId: string): ReplyRecord[] {
    const rows = this.db
      .prepare<[string], ReplyRow>(
        `SELECT * FROM reply WHERE business_id = ? ORDER BY reply_date DESC, created_at DESC`,
      )
      .all(businessId);
    return rows.map(mapReplyRow);
  }

  listSentMessagesForReply(businessId: string): SentMessageForReplyDto[] {
    const rows = this.db
      .prepare<
        [string],
        {
          id: string;
          draft_id: string;
          to_address: string;
          sent_at: string;
          subject: string;
        }
      >(
        `SELECT m.id, m.draft_id, m.to_address, m.sent_at, d.subject
         FROM message m
         JOIN draft d ON d.id = m.draft_id
         WHERE m.business_id = ? AND m.direction = 'out'
         ORDER BY m.sent_at DESC`,
      )
      .all(businessId);

    return rows.map((m) => {
      const activeRow = this.db
        .prepare<[string], ReplyRow>(
          `SELECT * FROM reply WHERE outbound_message_id = ? AND status = 'active' LIMIT 1`,
        )
        .get(m.id);
      return {
        messageId: m.id,
        draftId: m.draft_id,
        toAddress: m.to_address,
        sentAt: m.sent_at,
        subject: m.subject,
        activeReply: activeRow ? mapReplyRow(activeRow) : null,
      };
    });
  }

  recordManualReply(input: {
    businessId: string;
    outboundMessageId: string;
    outcome: ManualReplyOutcome;
    replyDate: string;
    notes?: string | null;
  }): ReplyRecord {
    const tx = this.db.transaction(() => {
      const biz = this.db
        .prepare<
          [string],
          { id: string; status: string; merged_into_id: string | null; pii_scrubbed_at: string | null }
        >('SELECT id, status, merged_into_id, pii_scrubbed_at FROM business WHERE id = ?')
        .get(input.businessId);
      if (!biz || biz.merged_into_id || biz.pii_scrubbed_at) {
        throw new Error('Target business is unavailable or has been redacted.');
      }

      const msg = this.db
        .prepare<
          [string, string],
          { id: string; business_id: string; to_address: string; sent_at: string; direction: string }
        >(
          `SELECT id, business_id, to_address, sent_at, direction
           FROM message
           WHERE id = ? AND business_id = ?`,
        )
        .get(input.outboundMessageId, input.businessId);
      if (!msg || msg.direction !== 'out') {
        throw new Error('Referenced sent outbound message not found for this business.');
      }

      const existingActive = this.db
        .prepare<[string], { id: string }>(
          `SELECT id FROM reply WHERE outbound_message_id = ? AND status = 'active' LIMIT 1`,
        )
        .get(msg.id);
      if (existingActive) {
        throw new Error(
          'A reply is already recorded for this sent email. Use Correct Reply to update the outcome.',
        );
      }

      validateManualReplyDate(input.replyDate, msg.sent_at);

      const now = nowIsoUtc();
      const id = newUlid();
      const cleanNotes = input.notes?.trim() || null;

      this.db
        .prepare(
          `INSERT INTO reply (
             id, business_id, outbound_message_id, outcome, reply_date, notes,
             status, corrected_from_id, superseded_by_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, NULL, ?, ?)`,
        )
        .run(id, input.businessId, msg.id, input.outcome, input.replyDate, cleanNotes, now, now);

      // Advance CRM stage 'Sent' -> 'Replied' safely if not already at Replied/Meeting/Won
      const stageCheck = validateCrmStageTransition({
        fromStageRaw: biz.status,
        toStage: 'Replied',
        source: 'system_reply_log',
      });
      if (stageCheck.valid) {
        const histId = newUlid();
        this.db
          .prepare(
            `UPDATE business SET status = 'Replied', crm_stage_updated_at = ?, updated_at = ? WHERE id = ?`,
          )
          .run(now, now, input.businessId);
        this.db
          .prepare(
            `INSERT INTO crm_stage_history (id, business_id, from_stage, to_stage, source, reason, created_at)
             VALUES (?, ?, ?, 'Replied', 'system_reply_log', ?, ?)`,
          )
          .run(histId, input.businessId, stageCheck.fromStage, `Manual reply logged (${input.outcome})`, now);
      }

      const activityBody = formatReplyActivityBody({
        outcome: input.outcome,
        replyDate: input.replyDate,
        toAddress: msg.to_address,
        notes: cleanNotes,
      });

      this.db
        .prepare(
          `INSERT INTO activity (id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at)
           VALUES (?, ?, 'user', 'reply', 'Manual reply logged', ?, ?, ?, ?)`,
        )
        .run(
          newUlid(),
          input.businessId,
          activityBody,
          JSON.stringify({
            replyId: id,
            outboundMessageId: msg.id,
            outcome: input.outcome,
            replyDate: input.replyDate,
          }),
          `reply:${id}`,
          now,
        );

      if (input.outcome === 'unsubscribe' && msg.to_address && !msg.to_address.includes('[redacted]')) {
        this.suppressionRepo.addSuppression({
          entityType: 'email',
          value: msg.to_address,
          reason: 'opt_out',
          sourceRef: `reply:${id}`,
        });
      }

      this.auditRepo.record({
        actor: 'human',
        action: 'crm.reply_logged',
        entity: 'reply',
        entityId: id,
        after: {
          businessId: input.businessId,
          outboundMessageId: msg.id,
          outcome: input.outcome,
          replyDate: input.replyDate,
        },
      });

      const saved = this.db
        .prepare<[string], ReplyRow>('SELECT * FROM reply WHERE id = ?')
        .get(id)!;
      return mapReplyRow(saved);
    });

    return tx.immediate();
  }

  correctManualReply(input: {
    replyId: string;
    outcome: ManualReplyOutcome;
    replyDate: string;
    notes?: string | null;
    correctionReason: string;
  }): ReplyRecord {
    const cleanReason = input.correctionReason.trim();
    if (!cleanReason) {
      throw new Error('Correction reason is required for audit trail.');
    }

    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare<[string], ReplyRow>('SELECT * FROM reply WHERE id = ?')
        .get(input.replyId);
      if (!existing) {
        throw new Error(`Reply record not found: ${input.replyId}`);
      }
      if (existing.status !== 'active') {
        throw new Error('Only the active reply record for a message can be corrected.');
      }

      const msg = this.db
        .prepare<[string], { id: string; to_address: string; sent_at: string }>(
          'SELECT id, to_address, sent_at FROM message WHERE id = ?',
        )
        .get(existing.outbound_message_id);
      if (!msg) {
        throw new Error('Original outbound message no longer exists.');
      }

      validateManualReplyDate(input.replyDate, msg.sent_at);

      const now = nowIsoUtc();
      const newId = newUlid();
      const cleanNotes = input.notes !== undefined ? (input.notes?.trim() || null) : existing.notes;

      this.db
        .prepare(
          `UPDATE reply
           SET status = 'corrected', updated_at = ?
           WHERE id = ?`,
        )
        .run(now, existing.id);

      this.db
        .prepare(
          `INSERT INTO reply (
             id, business_id, outbound_message_id, outcome, reply_date, notes,
             status, corrected_from_id, superseded_by_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL, ?, ?)`,
        )
        .run(
          newId,
          existing.business_id,
          existing.outbound_message_id,
          input.outcome,
          input.replyDate,
          cleanNotes,
          existing.id,
          now,
          now,
        );

      this.db
        .prepare(
          `UPDATE reply
           SET superseded_by_id = ?
           WHERE id = ?`,
        )
        .run(newId, existing.id);

      const activityBody = formatReplyActivityBody({
        outcome: input.outcome,
        replyDate: input.replyDate,
        toAddress: msg.to_address,
        notes: cleanNotes,
        correctionReason: cleanReason,
      });

      this.db
        .prepare(
          `INSERT INTO activity (id, business_id, actor_type, type, title, body, metadata_json, dedupe_key, created_at)
           VALUES (?, ?, 'user', 'reply_corrected', 'Reply outcome corrected', ?, ?, ?, ?)`,
        )
        .run(
          newUlid(),
          existing.business_id,
          activityBody,
          JSON.stringify({
            previousReplyId: existing.id,
            newReplyId: newId,
            previousOutcome: existing.outcome,
            newOutcome: input.outcome,
            reason: cleanReason,
          }),
          `reply_corrected:${newId}`,
          now,
        );

      if (input.outcome === 'unsubscribe' && msg.to_address && !msg.to_address.includes('[redacted]')) {
        this.suppressionRepo.addSuppression({
          entityType: 'email',
          value: msg.to_address,
          reason: 'opt_out',
          sourceRef: `reply:${newId}`,
        });
      }

      this.auditRepo.record({
        actor: 'human',
        action: 'crm.reply_corrected',
        entity: 'reply',
        entityId: newId,
        before: {
          replyId: existing.id,
          outcome: existing.outcome,
          replyDate: existing.reply_date,
          notes: existing.notes,
        },
        after: {
          replyId: newId,
          outcome: input.outcome,
          replyDate: input.replyDate,
          notes: cleanNotes,
          correctionReason: cleanReason,
        },
      });

      const created = this.db
        .prepare<[string], ReplyRow>('SELECT * FROM reply WHERE id = ?')
        .get(newId)!;
      return mapReplyRow(created);
    });

    return tx.immediate();
  }
}
