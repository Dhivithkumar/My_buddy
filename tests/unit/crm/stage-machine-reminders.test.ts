import { describe, expect, it } from 'vitest';
import {
  buildPhase5EventActivity,
  classifyReminderBucket,
  getLocalDayWindow,
  normalizeCrmStage,
  normalizeUtcIsoTimestamp,
  partitionRemindersForToday,
  resolveAutoAdvanceTargetStage,
  validateCrmStageTransition,
} from '../../../src/core/crm';

describe('Phase 6 CRM Stage Machine, Activity Rules & Reminder Bucketing', () => {
  it('permits valid forward/Lost/reopen transitions and rejects invalid jumps or wrong sources', () => {
    expect(normalizeCrmStage('discovered')).toBe('Discovered');

    const q = validateCrmStageTransition({
      fromStageRaw: 'Discovered',
      toStage: 'Qualified',
      source: 'user_manual',
    });
    expect(q.valid).toBe(true);

    // Invalid direct skip Discovered -> Sent or Won
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Discovered',
        toStage: 'Sent',
        source: 'user_manual',
      }).valid,
    ).toBe(false);
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Qualified',
        toStage: 'Won',
        source: 'user_manual',
      }).valid,
    ).toBe(false);

    // System AI draft source cannot jump straight to Sent or Replied
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Drafted',
        toStage: 'Sent',
        source: 'system_draft',
      }).valid,
    ).toBe(false);

    // Reopen from Lost to prior active stage works; reopening to Won is blocked
    const reopenOk = validateCrmStageTransition({
      fromStageRaw: 'Lost',
      toStage: 'Drafted',
      source: 'system_reopen',
      lastActiveStageBeforeLost: 'Drafted',
    });
    expect(reopenOk.valid).toBe(true);
    expect(reopenOk.isReopen).toBe(true);

    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Lost',
        toStage: 'Won',
        source: 'system_reopen',
        lastActiveStageBeforeLost: 'Meeting',
      }).valid,
    ).toBe(false);
  });

  it('auto-advances only expected pre-reply stages for draft and confirmed send events', () => {
    expect(resolveAutoAdvanceTargetStage('Discovered', 'draft_generated')).toBe('Drafted');
    expect(resolveAutoAdvanceTargetStage('Replied', 'draft_generated')).toBeNull();
    expect(resolveAutoAdvanceTargetStage('Drafted', 'email_sent')).toBe('Sent');
    expect(resolveAutoAdvanceTargetStage('Meeting', 'email_sent')).toBeNull();

    const act1 = buildPhase5EventActivity({
      kind: 'email_sent',
      messageId: 'msg_1',
      draftId: 'd_1',
      toAddress: 'a@b.in',
      gmailMessageId: 'gm_1',
    });
    expect(act1.dedupeKey).toBe('email_sent:msg_1');
  });

  it('partitions overdue, due_today, and upcoming reminders in local day window while storing UTC unchanged', () => {
    const storedUtc = normalizeUtcIsoTimestamp('2026-11-27T10:30:00+05:30');
    expect(storedUtc).toBe('2026-11-27T05:00:00.000Z');

    const localNow = new Date(2026, 10, 27, 14, 0, 0);
    const yesterday = new Date(2026, 10, 26, 18, 0, 0).toISOString();
    const todayEvening = new Date(2026, 10, 27, 18, 0, 0).toISOString();
    const tomorrowMorning = new Date(2026, 10, 28, 9, 0, 0).toISOString();

    const dayWindow = getLocalDayWindow(localNow);
    expect(classifyReminderBucket(yesterday, 'pending', dayWindow)).toBe('overdue');
    expect(classifyReminderBucket(todayEvening, 'pending', dayWindow)).toBe('due_today');
    expect(classifyReminderBucket(tomorrowMorning, 'pending', dayWindow)).toBe('upcoming');

    const grouped = partitionRemindersForToday(
      [
        { dueAt: yesterday, status: 'pending' as const },
        { dueAt: todayEvening, status: 'pending' as const },
        { dueAt: tomorrowMorning, status: 'pending' as const },
        { dueAt: yesterday, status: 'completed' as const },
      ],
      localNow,
    );

    expect(grouped.overdue).toHaveLength(1);
    expect(grouped.dueToday).toHaveLength(1);
    expect(grouped.upcoming).toHaveLength(1);
    expect(grouped.dueCount).toBe(2);
  });
});
