import { describe, expect, it } from 'vitest';
import {
  formatReplyActivityBody,
  isPositiveReplyOutcome,
  MANUAL_REPLY_OUTCOMES,
  validateCrmStageTransition,
  validateManualReplyDate,
} from '../../../src/core/crm';

describe('Phase 8 manual reply logging rules', () => {
  it('supports all required manual reply outcomes and classifies positive vs non-positive consistently', () => {
    expect(MANUAL_REPLY_OUTCOMES).toEqual([
      'interested',
      'not_interested',
      'meeting_requested',
      'asked_more_info',
      'not_now',
      'unsubscribe',
      'other',
    ]);

    expect(isPositiveReplyOutcome('interested')).toBe(true);
    expect(isPositiveReplyOutcome('meeting_requested')).toBe(true);
    expect(isPositiveReplyOutcome('asked_more_info')).toBe(true);

    expect(isPositiveReplyOutcome('not_interested')).toBe(false);
    expect(isPositiveReplyOutcome('not_now')).toBe(false);
    expect(isPositiveReplyOutcome('unsubscribe')).toBe(false);
    expect(isPositiveReplyOutcome('other')).toBe(false);
  });

  it('rejects invalid or implausibly early reply dates compared to sent timestamp', () => {
    expect(() => validateManualReplyDate('not-a-date', '2026-11-20T10:00:00Z')).toThrow(
      /valid timestamp/i,
    );
    expect(() =>
      validateManualReplyDate('2026-11-10T10:00:00Z', '2026-11-20T10:00:00Z'),
    ).toThrow(/earlier than the original sent email/i);
    expect(() =>
      validateManualReplyDate('2026-11-20T12:00:00Z', '2026-11-20T10:00:00Z'),
    ).not.toThrow();
  });

  it('formats auditable reply activity text including optional notes and correction reasons', () => {
    const body = formatReplyActivityBody({
      outcome: 'meeting_requested',
      replyDate: '2026-11-25T12:00:00Z',
      toAddress: 'owner@clinic.example',
      notes: 'Asked for Thursday morning demo.',
      correctionReason: 'Initially misclassified as interested.',
    });

    expect(body).toContain('Meeting requested');
    expect(body).toContain('owner@clinic.example');
    expect(body).toContain('2026-11-25');
    expect(body).toContain('Asked for Thursday morning demo.');
    expect(body).toContain('Initially misclassified as interested.');
  });

  it('allows system_reply_log transition from Sent -> Replied only when permitted by CRM state machine', () => {
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Sent',
        toStage: 'Replied',
        source: 'system_reply_log',
      }).valid,
    ).toBe(true);
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Replied',
        toStage: 'Replied',
        source: 'system_reply_log',
      }).valid,
    ).toBe(false);
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Lost',
        toStage: 'Replied',
        source: 'system_reply_log',
      }).valid,
    ).toBe(true);
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Won',
        toStage: 'Replied',
        source: 'system_reply_log',
      }).valid,
    ).toBe(false);
    expect(
      validateCrmStageTransition({
        fromStageRaw: 'Discovered',
        toStage: 'Replied',
        source: 'system_reply_log',
      }).valid,
    ).toBe(false);
  });
});
