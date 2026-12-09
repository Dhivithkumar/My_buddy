import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildOllamaOpenAiChatBody,
  parseOllamaOpenAiChatResponse,
  parseOllamaTagsResponse,
  routeProspectDrafts,
  validateOllamaEndpoint,
  type AiBatchRequest,
} from '../../../src/core/ai';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { SettingRepository } from '../../../src/db/repo/setting-repo';
import { OllamaClient } from '../../../src/main/ai/ollama-client';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeBatchRequest(prospectId = 'biz_01'): AiBatchRequest {
  return {
    model: 'qwen3:1.7b',
    styleSamples: [],
    cards: [
      {
        prospect_id: prospectId,
        business_name: 'Oak Dental Clinic',
        category: 'dental',
        city: 'Pune',
        country_code: 'IN',
        website_status: 'WEBSITE_POSSIBLY_OUTDATED',
        opportunity_id: null,
        opportunity_code: null,
        opportunity_title: 'Mobile Refresh',
        opportunity_angle: 'mobile viewport missing',
        service_id: null,
        service_code: null,
        service_name: 'Mobile Refresh',
        tone: 'consultative',
        language: 'en',
        excluded_facts: [],
        facts: [
          {
            fact_id: 'fact_1',
            key: 'has_viewport_meta',
            value: 'false',
            status: 'verified',
            source_rank: 3,
            evidence_ids: ['ev_1'],
            observed_at: '2026-11-27T08:00:00.000Z',
            review_badge: '[Human Verified]',
          },
        ],
      },
    ],
  };
}

describe('Ollama local AI provider & resource guardrails', () => {
  it('enforces strict loopback endpoint policy (rejects remote hosts)', () => {
    expect(validateOllamaEndpoint('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
    expect(validateOllamaEndpoint('http://localhost:11434')).toBe('http://localhost:11434');
    expect(() => validateOllamaEndpoint('https://api.example.com:11434')).toThrow(
      /local http|loopback/i,
    );
    expect(() => validateOllamaEndpoint('http://192.168.1.50:11434')).toThrow(
      /localhost|127\.0\.0\.1/i,
    );
  });

  it('builds safe single-parallel / short-keep-alive JSON request payloads', () => {
    const body = buildOllamaOpenAiChatBody(makeBatchRequest(), 'qwen3:1.7b');
    expect(body.model).toBe('qwen3:1.7b');
    expect(body.keep_alive).toBe('2m');
    expect(body.options.num_ctx).toBe(2048);
    expect(body.options.num_parallel).toBe(1);
    expect(body.response_format.type).toBe('json_object');
  });

  it('parses tags, handles valid draft JSON, and normalizes single-object output', () => {
    const tags = parseOllamaTagsResponse({
      models: [{ name: 'qwen3:1.7b' }, { name: 'llama3.2:3b' }],
    });
    expect(tags).toEqual(['qwen3:1.7b', 'llama3.2:3b']);

    const res = parseOllamaOpenAiChatResponse(
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                prospect_id: 'biz_01',
                subject: 'Mobile layout idea for Oak Dental Clinic',
                opener: {
                  text: 'Noticed your site lacks a mobile viewport tag.',
                  fact_id: 'fact_1',
                },
                bridge: {
                  text: 'Adding responsive styling improves mobile readability.',
                  fact_id: 'fact_1',
                },
                claims: [
                  {
                    slot: 'opener',
                    claim_text: 'Noticed your site lacks a mobile viewport tag.',
                    fact_id: 'fact_1',
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 64 },
      },
      'qwen3:1.7b',
      450,
    );

    expect(res.drafts).toHaveLength(1);
    expect(res.drafts[0]?.prospect_id).toBe('biz_01');
    expect(res.usage.inputTokens).toBe(120);
  });

  it('Decision 5: refuses inference cleanly when free RAM < 3,072 MB, DuckDB active, or render window active', async () => {
    const lowRamClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => 2500 },
    });
    expect(lowRamClient.checkResourceEligibility().ready).toBe(false);
    await expect(lowRamClient.generateBatchDrafts(makeBatchRequest())).rejects.toThrow(
      /3072 MB/,
    );

    const heavyJobClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => 8192, isHeavyJobActive: () => true },
    });
    await expect(heavyJobClient.generateBatchDrafts(makeBatchRequest())).rejects.toThrow(
      /DuckDB/i,
    );

    const renderClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => 8192, isRenderWindowActive: () => true },
    });
    await expect(renderClient.generateBatchDrafts(makeBatchRequest())).rejects.toThrow(
      /render window/i,
    );
  });

  it('Decision 5: aborts when memory pressure occurs mid-inference', async () => {
    let ramMb = 4500;
    const client = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => ramMb },
      fetchImpl: async () => {
        // Simulate memory drop during model load / inference
        ramMb = 1800;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"drafts":[]}' } }] }),
          { status: 200 },
        );
      },
    });

    await expect(client.generateBatchDrafts(makeBatchRequest())).rejects.toThrow(
      /Memory guard/i,
    );
  });

  it('falls back seamlessly to deterministic template when Ollama fails or outputs bad JSON', async () => {
    const failingOllama = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => 8192 },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: 'not json at all' } }] }),
          { status: 200 },
        ),
    });

    const req = makeBatchRequest();
    const routed = await routeProspectDrafts({
      aiEnabled: true,
      preferredModel: 'qwen3:1.7b',
      provider: failingOllama,
      cards: req.cards,
      styleSamples: req.styleSamples,
    });

    expect(routed.outcomes).toHaveLength(1);
    expect(routed.outcomes[0]?.source).toBe('template_fallback');
    expect(routed.outcomes[0]?.result.claims.length).toBeGreaterThanOrEqual(1);
  });

  it('reports unreachable server or missing model without downloading or pulling anything', async () => {
    const missingModelClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      model: 'qwen3:1.7b',
      fetchImpl: async () =>
        new Response(JSON.stringify({ models: [{ name: 'other:7b' }] }), { status: 200 }),
    });
    const check = await missingModelClient.checkServerAndModel();
    expect(check.reachable).toBe(true);
    expect(check.modelAvailable).toBe(false);
    expect(check.error).toContain('ollama pull qwen3:1.7b');

    const offlineClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      fetchImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
      },
    });
    const downCheck = await offlineClient.checkServerAndModel();
    expect(downCheck.reachable).toBe(false);
  });

  it('keeps Ollama disabled by default, handles inference timeout cleanly, and completes valid routed inference', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-ollama-def-'));
    tempDirs.push(dir);
    const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
    try {
      runMigrations(db);
      const settings = new SettingRepository(db).getOllamaSettings();
      expect(settings.enabled).toBe(false);
      expect(settings.model).toBe('qwen3:1.7b');
    } finally {
      db.close();
    }

    // Timeout simulation aborts cleanly
    const timeoutClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      timeoutMs: 30,
      guards: { getFreeSystemMb: () => 8192 },
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('Request aborted due to timeout'));
          });
        }),
    });
    await expect(timeoutClient.generateBatchDrafts(makeBatchRequest())).rejects.toThrow(
      /abort|timeout/i,
    );

    // Valid mocked local inference passes through routeProspectDrafts with zero external network
    const okClient = new OllamaClient({
      endpoint: 'http://127.0.0.1:11434',
      guards: { getFreeSystemMb: () => 8192 },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    drafts: [
                      {
                        prospect_id: 'biz_01',
                        subject: 'Quick mobile observation for Oak Dental',
                        opener: {
                          text: 'Noticed mobile viewport styling appears missing on your homepage.',
                          fact_id: 'fact_1',
                        },
                        bridge: {
                          text: 'Adding responsive viewport layout improves phone readability.',
                          fact_id: 'fact_1',
                        },
                        claims: [
                          {
                            slot: 'opener',
                            claim_text: 'mobile viewport styling appears missing',
                            fact_id: 'fact_1',
                          },
                        ],
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 150, completion_tokens: 80 },
          }),
          { status: 200 },
        ),
    });

    const req = makeBatchRequest();
    const routed = await routeProspectDrafts({
      aiEnabled: true,
      preferredModel: 'qwen3:1.7b',
      provider: okClient,
      cards: req.cards,
      styleSamples: [],
    });
    expect(routed.cloudCalls).toBe(1);
    expect(routed.fallbackCount).toBe(0);
    expect(routed.outcomes[0]?.source).not.toBe('template_fallback');
    expect(routed.outcomes[0]?.modelUsed).toBe('qwen3:1.7b');
    expect(routed.outcomes[0]?.result.claims[0]?.fact_id).toBe('fact_1');
  });
});
