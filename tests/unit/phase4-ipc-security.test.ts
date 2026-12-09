import { describe, expect, it } from 'vitest';
import {
  parseGetBusinessIntelBundleInput,
  parseListProspectsInput,
  parseRunBusinessIntelInput,
  parseRunCampaignIntelInput,
} from '../../src/shared/ipc-validation';

describe('Phase 4 IPC Zod validation & boundaries', () => {
  it('validates opportunity & scoring IPC payloads strictly', () => {
    expect(parseRunCampaignIntelInput({ campaignId: 'cmp_1' }).limit).toBe(500);
    expect(() => parseRunCampaignIntelInput({ campaignId: ' ', limit: 10 })).toThrow(
      /Invalid IPC payload/i,
    );
    expect(() => parseRunCampaignIntelInput({ campaignId: 'cmp_1', limit: 99999 })).toThrow(
      /Invalid IPC payload/i,
    );

    expect(parseRunBusinessIntelInput({ businessId: 'biz_1', campaignId: null }).businessId).toBe(
      'biz_1',
    );
    expect(() => parseRunBusinessIntelInput({ businessId: '', campaignId: 'c1' })).toThrow(
      /Invalid IPC payload/i,
    );

    expect(
      parseGetBusinessIntelBundleInput({ businessId: 'biz_1' }).businessId,
    ).toBe('biz_1');

    const defaults = parseListProspectsInput(undefined);
    expect(defaults.limit).toBe(50);
    expect(defaults.offset).toBe(0);
    expect(defaults.sortBy).toBe('score_desc');

    expect(() =>
      parseListProspectsInput({ minScore: -5 }),
    ).toThrow(/Invalid IPC payload/i);
    expect(() =>
      parseListProspectsInput({ limit: 5000 }),
    ).toThrow(/Invalid IPC payload/i);
  });
});
