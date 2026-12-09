import {
  buildReminderDedupeKey,
  normalizeCrmStage,
  normalizeUtcIsoTimestamp,
  partitionRemindersForToday,
  type CrmReminderRecord,
} from '../../core/crm';
import { newUlid, nowIsoUtc } from '../../core/ids';
import type { TodaySummaryDto } from '../../shared/types';
import type { SqliteDatabase } from '../client';
import { CrmRepository } from './crm-repo';

interface ReminderRow {
  id: string;
  business_id: string;
  due_at: string;
  note: string | null;
  status: 'pending' | 'completed' | 'cancelled';
  completed_at: string | null;
  cancelled_at: string | null;
  reschedule_count: number;
  last_rescheduled_at: string | null;
  dedupe_key: string | null;
  created_at: string;
  updated_at: string;
}

interface ReminderJoinedRow extends ReminderRow {
  business_name: string;
  business_status: string;
  business_city: string | null;
  business_category_code: string;
}

function mapReminderRow(row: ReminderRow): CrmReminderRecord {
  return {
    id: row.id,
    businessId: row.business_id,
    dueAt: row.due_at,
    note: row.note,
    status: row.status,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    rescheduleCount: row.reschedule_count,
    lastRescheduledAt: row.last_rescheduled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReminderJoinedRow(row: ReminderJoinedRow): CrmReminderRecord {
  return {
    ...mapReminderRow(row),
    businessName: row.business_name,
    businessStage: normalizeCrmStage(row.business_status),
    businessCity: row.business_city,
    businessCategoryCode: row.business_category_code,
  };
}

export class ReminderRepository {
  private readonly crmRepo: CrmRepository;

  constructor(private readonly db: SqliteDatabase) {
    this.crmRepo = new CrmRepository(db);
  }

  getById(id: string): CrmReminderRecord | null {
    const row = this.db
      .prepare<[string], ReminderJoinedRow>(
        `SELECT r.*, b.display_name AS business_name, b.status AS business_status,
                b.city AS business_city, b.category_code AS business_category_code
         FROM reminder r
         JOIN business b ON b.id = r.business_id
         WHERE r.id = ?`,
      )
      .get(id);
    return row ? mapReminderJoinedRow(row) : null;
  }

  listForBusiness(businessId: string): CrmReminderRecord[] {
    const rows = this.db
      .prepare<[string], ReminderJoinedRow>(
        `SELECT r.*, b.display_name AS business_name, b.status AS business_status,
                b.city AS business_city, b.category_code AS business_category_code
         FROM reminder r
         JOIN business b ON b.id = r.business_id
         WHERE r.business_id = ?
         ORDER BY
           CASE r.status WHEN 'pending' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END ASC,
           r.due_at ASC`,
      )
      .all(businessId);
    return rows.map(mapReminderJoinedRow);
  }

  listToday(now: Date = new Date()): TodaySummaryDto {
    const rows = this.db
      .prepare<[], ReminderJoinedRow>(
        `SELECT r.*, b.display_name AS business_name, b.status AS business_status,
                b.city AS business_city, b.category_code AS business_category_code
         FROM reminder r
         JOIN business b ON b.id = r.business_id
         WHERE r.status = 'pending'
           AND b.merged_into_id IS NULL
         ORDER BY r.due_at ASC`,
      )
      .all();

    const mapped = rows.map(mapReminderJoinedRow);
    const partitioned = partitionRemindersForToday(mapped, now);

    return {
      overdue: partitioned.overdue.map((r) => ({ ...r, bucket: 'overdue' })),
      dueToday: partitioned.dueToday.map((r) => ({ ...r, bucket: 'due_today' })),
      upcoming: partitioned.upcoming.map((r) => ({ ...r, bucket: 'upcoming' })),
      dueCount: partitioned.dueCount,
      generatedAt: nowIsoUtc(),
    };
  }

  createReminder(input: {
    businessId: string;
    dueAtIso: string;
    note?: string | null;
    clientRequestId?: string | null;
  }): CrmReminderRecord {
    const dueUtc = normalizeUtcIsoTimestamp(input.dueAtIso);
    const cleanNote = input.note?.trim() || null;

    const tx = this.db.transaction(() => {
      const biz = this.db
        .prepare<[string], { id: string; merged_into_id: string | null }>(
          'SELECT id, merged_into_id FROM business WHERE id = ?',
        )
        .get(input.businessId);
      if (!biz || biz.merged_into_id) {
        throw new Error(`Business not found or merged: ${input.businessId}`);
      }

      const dedupeKey = buildReminderDedupeKey(
        input.businessId,
        dueUtc,
        cleanNote,
        input.clientRequestId,
      );
      const existing = this.db
        .prepare<[string], ReminderRow>('SELECT * FROM reminder WHERE dedupe_key = ?')
        .get(dedupeKey);
      if (existing) {
        return this.getById(existing.id)!;
      }

      const id = newUlid();
      const now = nowIsoUtc();

      this.db
        .prepare(
          `INSERT INTO reminder (
             id, business_id, due_at, note, status, completed_at, cancelled_at,
             reschedule_count, last_rescheduled_at, dedupe_key, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'pending', NULL, NULL, 0, NULL, ?, ?, ?)`,
        )
        .run(id, input.businessId, dueUtc, cleanNote, dedupeKey, now, now);

      this.crmRepo.insertActivityIdempotent(
        input.businessId,
        {
          actorType: 'user',
          type: 'reminder_created',
          title: 'Follow-up reminder scheduled',
          body: cleanNote ? `${cleanNote} (Due: ${dueUtc})` : `Due: ${dueUtc}`,
          metadata: { reminderId: id, dueAt: dueUtc },
          dedupeKey: `rem_create:${id}`,
        },
        now,
      );

      return this.getById(id)!;
    });

    return tx.immediate();
  }

  completeReminder(reminderId: string): CrmReminderRecord {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare<[string], ReminderRow>('SELECT * FROM reminder WHERE id = ?')
        .get(reminderId);
      if (!row) {
        throw new Error(`Reminder not found: ${reminderId}`);
      }
      if (row.status === 'cancelled') {
        throw new Error('Cancelled reminder cannot be completed.');
      }
      if (row.status === 'completed') {
        return this.getById(row.id)!;
      }

      const now = nowIsoUtc();
      this.db
        .prepare(
          `UPDATE reminder
           SET status = 'completed', completed_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, row.id);

      this.crmRepo.insertActivityIdempotent(
        row.business_id,
        {
          actorType: 'user',
          type: 'reminder_completed',
          title: 'Follow-up reminder completed',
          body: row.note ?? `Completed follow-up (scheduled for ${row.due_at})`,
          metadata: { reminderId: row.id, dueAt: row.due_at, completedAt: now },
          dedupeKey: `rem_done:${row.id}`,
        },
        now,
      );

      return this.getById(row.id)!;
    });

    return tx.immediate();
  }

  rescheduleReminder(input: {
    reminderId: string;
    dueAtIso: string;
    reason?: string | null;
  }): CrmReminderRecord {
    const nextDueUtc = normalizeUtcIsoTimestamp(input.dueAtIso);
    const cleanReason = input.reason?.trim() || null;

    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare<[string], ReminderRow>('SELECT * FROM reminder WHERE id = ?')
        .get(input.reminderId);
      if (!row) {
        throw new Error(`Reminder not found: ${input.reminderId}`);
      }
      if (row.status !== 'pending') {
        throw new Error(`Only pending reminders can be rescheduled (status: ${row.status}).`);
      }

      const now = nowIsoUtc();
      const nextCount = row.reschedule_count + 1;

      this.db
        .prepare(
          `UPDATE reminder
           SET due_at = ?,
               reschedule_count = ?,
               last_rescheduled_at = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(nextDueUtc, nextCount, now, now, row.id);

      this.crmRepo.insertActivityIdempotent(
        row.business_id,
        {
          actorType: 'user',
          type: 'reminder_rescheduled',
          title: 'Follow-up reminder rescheduled',
          body: cleanReason
            ? `${row.due_at} → ${nextDueUtc} (${cleanReason})`
            : `${row.due_at} → ${nextDueUtc}`,
          metadata: {
            reminderId: row.id,
            previousDueAt: row.due_at,
            newDueAt: nextDueUtc,
            rescheduleCount: nextCount,
          },
          dedupeKey: `rem_resched:${row.id}:${nextCount}`,
        },
        now,
      );

      return this.getById(row.id)!;
    });

    return tx.immediate();
  }

  cancelReminder(reminderId: string): CrmReminderRecord {
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare<[string], ReminderRow>('SELECT * FROM reminder WHERE id = ?')
        .get(reminderId);
      if (!row) {
        throw new Error(`Reminder not found: ${reminderId}`);
      }
      if (row.status === 'completed') {
        throw new Error('Completed reminder cannot be cancelled.');
      }
      if (row.status === 'cancelled') {
        return this.getById(row.id)!;
      }

      const now = nowIsoUtc();
      this.db
        .prepare(
          `UPDATE reminder
           SET status = 'cancelled', cancelled_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, row.id);

      this.crmRepo.insertActivityIdempotent(
        row.business_id,
        {
          actorType: 'user',
          type: 'reminder_cancelled',
          title: 'Follow-up reminder cancelled',
          body: row.note ?? `Cancelled reminder due ${row.due_at}`,
          metadata: { reminderId: row.id, dueAt: row.due_at, cancelledAt: now },
          dedupeKey: `rem_cancel:${row.id}`,
        },
        now,
      );

      return this.getById(row.id)!;
    });

    return tx.immediate();
  }
}
