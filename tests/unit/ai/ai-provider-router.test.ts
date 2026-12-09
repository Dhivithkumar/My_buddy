import { describe, expect, it, vi } from 'vitest';
import {
  buildIsolatedFactCard,
  routeProspectDrafts,
  type AiCacheStore,
  type AiProviderAdapter,
  type FactCard,
} from '../../../src/core/ai';
import { AiProviderError } from '../../../src/core/ai/provider';
import { GeminiApiClient } from '../../../src/main/ai/gemini-client';

function buildCards(count: number): FactCard[] {
  return Array.from({ length: count }, (_, idx) =>
    buildIsolatedFactCard({
      business: {
        id: `biz_${idx + 1}`,
        displayName: `Clinic ${idx + 1}`,
        categoryCode: 'dental_clinic',
        city: 'Pune',
        countryCode: 'IN',
      },
      websiteClassification: 'NO_WEBSITE_FOUND',
      facts: [
        {
          id: `fact_${idx + 1}`,
          businessId: `biz_${idx + 1}`,
          key: 'website_classification',
          valueJson: '"NO_WEBSITE_FOUND"',
          status: 'verified',
          evidenceIdsJson: `["ev_${idx + 1}"]`,
          confirmedBy: 'human',
          sourceRank: 1,
          supersededById: null,
          hasConflict: false,
          createdAt: '2026-11-24T00:00:00.000Z',
        },
      ],
      opportunity: {
        id: `opp_${idx + 1}`,
        code: 'NO_SITE_OPPORTUNITY',
        title: 'Build first official website',
        angle: 'Give patients verified location and phone details online',
        serviceId: 'svc_1',
        serviceCode: 'WEB_STARTER',
        serviceName: 'Starter Website',
      },
      nowIso: '2026-11-26T00:00:00.000Z',
    }),
  );
}

describe('Phase 5 GeminiApiClient & AiDraftRouter', () => {
  it('sends Gemini REST payload via x-goog-api-key header with thinking disabled and parses valid JSON', async () => {
    const fetchSpy = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain('/v1beta/models/gemini-2.5-flash-lite:generateContent');
      expect(String(url)).not.toContain('key=');
      const headers = init?.headers as Record<string, string>;
      expect(headers['x-goog-api-key']).toBe('AIza-test-secret-key-0001');
      const body = JSON.parse(String(init?.body));
      expect(body.generationConfig.responseMimeType).toBe('application/json');
      expect(body.generationConfig.thinkingConfig.thinkingBudget).toBe(0);

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      drafts: [
                        {
                          prospect_id: 'biz_1',
                          subject: 'Official site for Clinic 1',
                          opener: { text: 'Noticed Clinic 1 has no listed website.', fact_id: 'fact_1' },
                          bridge: { text: 'An official page makes inquiries easier.', fact_id: 'fact_1' },
                          claims: [
                            { slot: 'opener', claim_text: 'Clinic 1 has no listed website', fact_id: 'fact_1' },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new GeminiApiClient({
      apiKey: 'AIza-test-secret-key-0001',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    const result = await client.generateBatchDrafts({
      cards: buildCards(1),
      styleSamples: [],
    });

    expect(result.drafts).toHaveLength(1);
    expect(result.usage.inputTokens).toBe(120);
    expect(result.usage.outputTokens).toBe(45);
  });

  it('chunks batches at max 5, uses cache, repairs invalid item, and falls back safely', async () => {
    const cards = buildCards(12);
    const cacheMap = new Map<string, string>();
    const cachedFactIds: string[][] = [];
    const cacheStore: AiCacheStore = {
      get: (k) => cacheMap.get(k) ?? null,
      set: (entry) => {
        cacheMap.set(entry.cacheKey, entry.responseJson);
        if (entry.factIds) {
          cachedFactIds.push([...entry.factIds]);
        }
      },
    };

    const batchSizes: number[] = [];
    const mockProvider: AiProviderAdapter = {
      id: 'gemini',
      model: 'gemini-2.5-flash-lite',
      async generateBatchDrafts(req) {
        batchSizes.push(req.cards.length);
        // Make biz_2 fail validation even on single repair attempt to test deterministic fallback
        return {
          model: 'gemini-2.5-flash-lite',
          latencyMs: 50,
          usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0 },
          drafts: req.cards.map((c) => ({
            prospect_id: c.prospect_id,
            subject: `Note for ${c.business_name}`,
            opener: {
              text: `Verified setup note for ${c.business_name}.`,
              fact_id: c.prospect_id === 'biz_2' ? 'hallucinated_fact' : c.facts[0]!.fact_id,
            },
            bridge: {
              text: 'Practical local site option.',
              fact_id: c.facts[0]!.fact_id,
            },
            claims: [
              {
                slot: 'opener',
                claim_text: `Verified note`,
                fact_id: c.prospect_id === 'biz_2' ? 'hallucinated_fact' : c.facts[0]!.fact_id,
              },
            ],
          })),
        };
      },
    };

    const firstPass = await routeProspectDrafts({
      cards,
      styleSamples: [],
      provider: mockProvider,
      aiEnabled: true,
      cacheStore,
    });

    // 5 + 1 repair retry for biz_2 + 5 + 2 chunks
    expect(batchSizes).toEqual([5, 1, 5, 2]);
    expect(cachedFactIds.length).toBe(11);
    expect(cachedFactIds.every((ids) => ids.length === 1)).toBe(true);
    expect(firstPass.fallbackCount).toBe(1);
    const biz2Outcome = firstPass.outcomes.find((o) => o.prospectId === 'biz_2')!;
    expect(biz2Outcome.source).toBe('template_fallback');
    expect(biz2Outcome.result.claims.every((c) => c.fact_id === 'fact_2')).toBe(true);

    // Re-running on same cards should hit cache for all 11 valid cloud items and only call fallback/cloud for biz_2
    const callsBefore = batchSizes.length;
    const secondPass = await routeProspectDrafts({
      cards,
      styleSamples: [],
      provider: mockProvider,
      aiEnabled: false,
      cacheStore,
    });

    expect(secondPass.cacheHits).toBe(11);
    expect(batchSizes.length).toBe(callsBefore);
  });

  it('uses bounded half-batch retry (max 2 sub-batches) on invalid_response instead of N single-card calls', async () => {
    const cards = buildCards(5);
    const batchSizes: number[] = [];

    const mockProvider: AiProviderAdapter = {
      id: 'groq',
      model: 'llama-3.3-70b-versatile',
      async generateBatchDrafts(req) {
        batchSizes.push(req.cards.length);
        if (req.cards.length === 5) {
          throw new AiProviderError({
            code: 'invalid_response',
            providerId: 'groq',
            message: 'Truncated JSON on 5-card batch',
          });
        }
        return {
          model: 'llama-3.3-70b-versatile',
          latencyMs: 30,
          usage: { inputTokens: 80, outputTokens: 40, cachedTokens: 0 },
          drafts: req.cards.map((c) => ({
            prospect_id: c.prospect_id,
            subject: `Site note for ${c.business_name}`,
            opener: { text: `Noticed ${c.business_name} has no website.`, fact_id: c.facts[0]!.fact_id },
            bridge: { text: 'A clean site helps patients.', fact_id: c.facts[0]!.fact_id },
            claims: [{ slot: 'opener', claim_text: 'No website', fact_id: c.facts[0]!.fact_id }],
          })),
        };
      },
    };

    const result = await routeProspectDrafts({
      cards,
      styleSamples: [],
      provider: mockProvider,
      aiEnabled: true,
    });

    // 5-card batch fails -> split in half once: [3, 2] (3 total calls instead of 1 + 5 = 6)
    expect(batchSizes).toEqual([5, 3, 2]);
    expect(result.cloudCalls).toBe(3);
    expect(result.fallbackCount).toBe(0);
    expect(result.outcomes.every((o) => o.source === 'cloud_groq')).toBe(true);
  });

  it('invalidates cached drafts when styleSamples change', async () => {
    const cards = buildCards(1);
    const cacheMap = new Map<string, string>();
    const cacheStore: AiCacheStore = {
      get: (k) => cacheMap.get(k) ?? null,
      set: (entry) => cacheMap.set(entry.cacheKey, entry.responseJson),
    };

    const mockProvider: AiProviderAdapter = {
      id: 'gemini',
      model: 'gemini-2.5-flash-lite',
      async generateBatchDrafts(req) {
        return {
          model: 'gemini-2.5-flash-lite',
          latencyMs: 20,
          usage: { inputTokens: 50, outputTokens: 30, cachedTokens: 0 },
          drafts: req.cards.map((c) => ({
            prospect_id: c.prospect_id,
            subject: `Note for ${c.business_name}`,
            opener: { text: `Noticed ${c.business_name}.`, fact_id: c.facts[0]!.fact_id },
            bridge: { text: 'Helpful website option.', fact_id: c.facts[0]!.fact_id },
            claims: [{ slot: 'opener', claim_text: 'Noticed', fact_id: c.facts[0]!.fact_id }],
          })),
        };
      },
    };

    const pass1 = await routeProspectDrafts({
      cards,
      styleSamples: ['Calm consultative tone.'],
      provider: mockProvider,
      aiEnabled: true,
      cacheStore,
    });
    expect(pass1.cloudCalls).toBe(1);
    expect(pass1.cacheHits).toBe(0);

    const pass2 = await routeProspectDrafts({
      cards,
      styleSamples: ['Direct punchy tone.'],
      provider: mockProvider,
      aiEnabled: true,
      cacheStore,
    });
    expect(pass2.cloudCalls).toBe(1);
    expect(pass2.cacheHits).toBe(0);
  });
});
