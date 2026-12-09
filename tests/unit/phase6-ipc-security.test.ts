import { describe, expect, it } from 'vitest';
import {
  parseCrmAddNoteInput,
  parseCrmCreateReminderInput,
  parseCrmTransitionStageInput,
  parseExportProspectsInput,
  parseInsightsDashboardInput,
} from '../../src/shared/ipc-validation';

describe('Phase 6 IPC Zod Validation & Boundaries', () => {
  it('validates clean CRM, Reminder, Insights & Export payloads and rejects invalid inputs', () => {
    expect(
      parseCrmTransitionStageInput({
        businessId: 'biz_1',
        toStage: 'Lost',
        reason: 'Out of budget',
      }).toStage,
    ).toBe('Lost');

    expect(() =>
      parseCrmTransitionStageInput({
        businessId: 'biz_1',
        toStage: 'AutoPaid' as never,
      }),
    ).toThrow();

    expect(() =>
      parseCrmAddNoteInput({
        businessId: 'biz_1',
        body: '   ',
      }),
    ).toThrow();

    expect(() =>
      parseCrmCreateReminderInput({
        businessId: 'biz_1',
        dueAtIso: 'not-a-valid-date',
      }),
    ).toThrow();

    expect(
      parseInsightsDashboardInput(undefined).campaignId,
    ).toBeUndefined();

    expect(() =>
      parseExportProspectsInput({
        format: 'pdf' as never,
        mode: 'filtered',
      }),
    ).toThrow();

    expect(
      parseExportProspectsInput({
        format: 'xlsx',
        mode: 'selected',
        selectedBusinessIds: ['b1', 'b2'],
      }).format,
    ).toBe('xlsx');
  });
});
