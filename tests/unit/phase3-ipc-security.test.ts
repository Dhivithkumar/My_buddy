import { describe, expect, it } from 'vitest';
import {
  parseAddManualNoteInput,
  parseContactDecisionInput,
  parseFactDecisionInput,
  parseResearchBusinessInput,
  parseStartCampaignResearchInput,
  parseWebsiteOverrideInput,
} from '../../src/shared/ipc-validation';

describe('Phase 3 IPC Zod validation & security boundaries', () => {
  it('rejects non-HTTP schemes, empty notes, and missing URLs in manual website overrides', () => {
    expect(() =>
      parseWebsiteOverrideInput({
        businessId: 'biz1',
        mode: 'official_url',
        url: 'javascript:alert(1)',
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseWebsiteOverrideInput({
        businessId: 'biz1',
        mode: 'official_url',
      }),
    ).toThrow(/Invalid IPC payload/i);

    expect(
      parseWebsiteOverrideInput({
        businessId: 'biz1',
        mode: 'no_website',
      }).mode,
    ).toBe('no_website');

    expect(() =>
      parseAddManualNoteInput({
        businessId: 'biz1',
        noteText: ' ',
      }),
    ).toThrow(/Invalid IPC payload/i);
  });

  it('validates research, fact, and contact decision payloads strictly', () => {
    expect(
      parseStartCampaignResearchInput({
        campaignId: 'cmp1',
        enableCandidateProbe: false,
        enableCtLookup: false,
      }).limit,
    ).toBe(250);

    expect(() =>
      parseFactDecisionInput({ factId: 'f1', decision: 'auto_approve' }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseContactDecisionInput({ contactId: 'c1', decision: 'delete' }),
    ).toThrow(/Invalid IPC payload/i);

    expect(() =>
      parseResearchBusinessInput({
        businessId: 'biz1',
        manualCandidateUrl: 'ftp://example.com/file',
      }),
    ).toThrow(/Invalid IPC payload/i);
  });
});
