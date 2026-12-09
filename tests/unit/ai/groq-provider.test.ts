import { Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGroqChatCompletionBody,
  buildIsolatedFactCard,
  DEFAULT_GROQ_MODEL,
  parseGroqChatCompletionResponse,
  routeProspectDrafts,
  SUPPORTED_GROQ_MODELS,
  type AiCacheStore,
  type AiProviderAdapter,
  type FactCard,
} from '../../../src/core/ai';
import { validateDraftClaims } from '../../../src/core/outreach';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { BusinessRepository } from '../../../src/db/repo/business-repo';
import { SecretRepository } from '../../../src/db/repo/secret-repo';
import { ServiceRepository } from '../../../src/db/repo/service-repo';
import { SettingRepository } from '../../../src/db/repo/setting-repo';
import { GeminiApiClient } from '../../../src/main/ai/gemini-client';
import {
  GROQ_FAST_MODEL,
  GroqApiClient,
  isSupportedGroqModel,
} from '../../../src/main/ai/groq-client';
import { MainDraftRunner } from '../../../src/main/ai/draft-runner';
import { MainSecretVault } from '../../../src/main/gmail/token-store';
import { createLogger } from '../../../src/main/logger';
import { QuotaRepository } from '../../../src/db/repo/quota-repo';
import { GlobalRateGovernor } from '../../../src/worker/governor';

vi.mock('../../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

function buildCard(prospectId = 'biz_groq_1', factIds = ['fact_1']): FactCard {
  return buildIsolatedFactCard({
    business: {
      id: prospectId,
      displayName: 'Kovai Dental Care',
      categoryCode: 'dental',
      city: 'Coimbatore',
      countryCode: 'IN',
    },
    websiteClassification: 'NO_WEBSITE_FOUND',
    facts: factIds.map((fid) => ({
      id: fid,
      businessId: prospectId,
      key: 'no_website_found_in_checked_sources',
      valueJson: 'true',
      status: 'verified' as const,
      evidenceIdsJson: '["ev_1"]',
      confirmedBy: 'human' as const,
      sourceRank: 1,
      supersededById: null,
      hasConflict: false,
      createdAt: '2026-11-26T00:00:00.000Z',
    })),
    opportunity: {
      id: 'opp_1',
      code: 'NO_SITE',
      title: 'Launch Clinic Website',
      angle: 'Help patients verify hours and book appointments',
      serviceId: 'svc_1',
      serviceCode: 'WEB_STARTER',
      serviceName: 'Starter Website',
    },
    nowIso: '2026-11-27T00:00:00.000Z',
  });
}

function makeGroqSuccessPayload(prospectId = 'biz_groq_1', factId = 'fact_1') {
  return {
    choices: [
      {
        message: {
          content: JSON.stringify({
            drafts: [
              {
                prospect_id: prospectId,
                subject: 'Website option for Kovai Dental Care',
                opener: {
                  text: 'Noticed Kovai Dental Care has no website listed in checked directories.',
                  fact_id: factId,
                },
                bridge: {
                  text: 'A clear clinic page makes verified phone and hours easy to find.',
                  fact_id: factId,
                },
                claims: [
                  {
                    slot: 'opener',
                    claim_text: 'No website listed in checked directories',
                    fact_id: factId,
                  },
                ],
              },
            ],
          }),
        },
      },
    ],
    usage: { prompt_tokens: 140, completion_tokens: 55 },
  };
}

describe('Groq OpenAI-compatible AI Provider, Fallback Router & Security Guards', () => {
  const openDbs: Array<{ close: () => void }> = [];
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('builds valid Groq OpenAI chat bodies, parses JSON, and handles HTTP success', async () => {
    const cards = [buildCard()];
    const reqBody = buildGroqChatCompletionBody({ cards, styleSamples: [] }, DEFAULT_GROQ_MODEL);
    expect(reqBody.model).toBe(DEFAULT_GROQ_MODEL);
    expect(SUPPORTED_GROQ_MODELS).toContain(DEFAULT_GROQ_MODEL);
    expect(reqBody.body.max_tokens).toBe(1800);
    expect(reqBody.body.response_format.type).toBe('json_object');

    const fetchSpy = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.groq.com/openai/v1/chat/completions');
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer gsk_mock_valid_token_9999');
      return new Response(JSON.stringify(makeGroqSuccessPayload()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = new GroqApiClient({
      apiKey: 'gsk_mock_valid_token_9999',
      fetchImpl: fetchSpy as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });

    const res = await client.generateBatchDrafts({ cards, styleSamples: [] });
    expect(res.drafts).toHaveLength(1);
    expect(res.model).toBe(DEFAULT_GROQ_MODEL);
    expect(res.usage.inputTokens).toBe(140);
    expect(res.usage.outputTokens).toBe(55);
  });

  it('routes Gemini failure -> Groq fallback -> optional Ollama -> deterministic template accurately', async () => {
    const card = buildCard();
    const geminiRateLimited: AiProviderAdapter = {
      id: 'gemini',
      model: 'gemini-2.5-flash-lite',
      async generateBatchDrafts() {
        const client = new GeminiApiClient({
          apiKey: 'AIzaMockKey',
          fetchImpl: (async () =>
            new Response('quota exceeded', { status: 429 })) as unknown as typeof fetch,
        });
        return client.generateBatchDrafts({ cards: [card], styleSamples: [] });
      },
    };
    const groqHealthy = new GroqApiClient({
      apiKey: 'gsk_mock_key_abc123456',
      fetchImpl: (async () =>
        new Response(JSON.stringify(makeGroqSuccessPayload()), { status: 200 })) as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });

    // 1) Gemini 429 -> Groq succeeds
    const cacheMap = new Map<string, string>();
    const cacheStore: AiCacheStore = {
      get: (k) => cacheMap.get(k) ?? null,
      set: (entry) => cacheMap.set(entry.cacheKey, entry.responseJson),
    };
    const fallbackToGroq = await routeProspectDrafts({
      cards: [card],
      styleSamples: [],
      provider: geminiRateLimited,
      providers: [geminiRateLimited, groqHealthy],
      aiEnabled: true,
      cacheStore,
    });
    expect(fallbackToGroq.outcomes[0]!.source).toBe('cloud_groq');
    expect(fallbackToGroq.outcomes[0]!.conclusion.provider).toBe('groq');
    expect(fallbackToGroq.fallbackCount).toBe(0);

    // Second pass reuses Groq cache cleanly without making another Groq HTTP call
    const failingGroqIfCalled = new GroqApiClient({
      apiKey: 'gsk_mock_key_abc123456',
      fetchImpl: (async () => {
        throw new Error('Should not call Groq HTTP when cache matches');
      }) as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });
    const cacheHitRun = await routeProspectDrafts({
      cards: [card],
      styleSamples: [],
      provider: geminiRateLimited,
      providers: [geminiRateLimited, failingGroqIfCalled],
      aiEnabled: true,
      cacheStore,
    });
    expect(cacheHitRun.cacheHits).toBe(1);
    expect(cacheHitRun.outcomes[0]!.source).toBe('cache');

    // 2) Gemini + Groq fail -> Ollama succeeds
    const groq503 = new GroqApiClient({
      apiKey: 'gsk_mock_key_abc123456',
      maxRetries: 1,
      fetchImpl: (async () => new Response('down', { status: 503 })) as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });
    const ollamaOk: AiProviderAdapter = {
      id: 'ollama',
      model: 'qwen3:1.7b',
      async generateBatchDrafts() {
        return {
          model: 'qwen3:1.7b',
          latencyMs: 25,
          usage: { inputTokens: 80, outputTokens: 40, cachedTokens: 0 },
          drafts: [makeGroqSuccessPayload().choices[0]!.message.content].map(
            (s) => JSON.parse(s).drafts[0],
          ),
        };
      },
    };
    const fallbackToOllama = await routeProspectDrafts({
      cards: [card],
      styleSamples: [],
      provider: geminiRateLimited,
      providers: [geminiRateLimited, groq503, ollamaOk],
      aiEnabled: true,
    });
    expect(fallbackToOllama.outcomes[0]!.source).toBe('local_ollama');
    expect(fallbackToOllama.outcomes[0]!.conclusion.provider).toBe('ollama');

    // 3) All providers unavailable -> template fallback succeeds
    const allFail = await routeProspectDrafts({
      cards: [card],
      styleSamples: [],
      provider: geminiRateLimited,
      providers: [geminiRateLimited, groq503],
      aiEnabled: true,
    });
    expect(allFail.fallbackCount).toBe(1);
    expect(allFail.outcomes[0]!.source).toBe('template_fallback');
    expect(allFail.outcomes[0]!.validationErrors.length).toBeGreaterThan(0);
  });

  it('rejects invalid API key without retry, blocks credential switching, and handles invalid model IDs', async () => {
    const authFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: { message: 'Invalid API Key', code: 'invalid_api_key' } }),
        { status: 401 },
      ),
    );
    const badKeyClient = new GroqApiClient({
      apiKey: 'gsk_bad_key_secret_token',
      maxRetries: 2,
      fetchImpl: authFetch as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });

    const connCheck = await badKeyClient.testConnection();
    expect(connCheck.ok).toBe(false);
    expect(connCheck.code).toBe('auth_error');
    expect(authFetch).toHaveBeenCalledTimes(1); // Zero retries on 401

    // Credential failure must NOT switch into Ollama silently or expose secrets
    const fallbackProviderCalled = vi.fn();
    const downstream: AiProviderAdapter = {
      id: 'ollama',
      model: 'qwen3:1.7b',
      async generateBatchDrafts() {
        fallbackProviderCalled();
        throw new Error('should not run');
      },
    };
    const authFailRoute = await routeProspectDrafts({
      cards: [buildCard()],
      styleSamples: [],
      provider: badKeyClient,
      providers: [badKeyClient, downstream],
      aiEnabled: true,
    });
    expect(fallbackProviderCalled).not.toHaveBeenCalled();
    expect(authFailRoute.providerErrors[0]!.code).toBe('auth_error');
    expect(authFailRoute.outcomes[0]!.source).toBe('template_fallback');

    const badModelFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: { message: 'The model nonexistent-model does not exist', code: 'model_not_found' },
        }),
        { status: 404 },
      ),
    );
    const badModelClient = new GroqApiClient({
      apiKey: 'gsk_valid_key_placeholder',
      model: 'nonexistent-model',
      fetchImpl: badModelFetch as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });
    const modelCheck = await badModelClient.testConnection();
    expect(modelCheck.ok).toBe(false);
    expect(modelCheck.code).toBe('invalid_model');
    expect(modelCheck.message).toContain('nonexistent-model');
    expect(badModelFetch).toHaveBeenCalledTimes(1);
  });

  it('handles 429 Retry-After, 5xx retries, timeouts, connection errors, malformed outputs, claim rejection, cancellation, and log redaction', async () => {
    // 429 with short Retry-After waits cleanly then succeeds
    const sleeps: number[] = [];
    let attempt429 = 0;
    const rateClient = new GroqApiClient({
      apiKey: 'gsk_test_retry_after_key',
      maxRetries: 2,
      maxRetryAfterWaitMs: 5_000,
      sleepMs: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: (async () => {
        attempt429 += 1;
        if (attempt429 === 1) {
          return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
            status: 429,
            headers: { 'Retry-After': '2' },
          });
        }
        return new Response(JSON.stringify(makeGroqSuccessPayload()), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const okAfter429 = await rateClient.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] });
    expect(okAfter429.drafts).toHaveLength(1);
    expect(sleeps).toEqual([2000]);

    // 5xx bounded retries fail cleanly after maxRetries
    let count5xx = 0;
    const client5xx = new GroqApiClient({
      apiKey: 'gsk_test_5xx_key',
      maxRetries: 2,
      sleepMs: async () => undefined,
      fetchImpl: (async () => {
        count5xx += 1;
        return new Response('upstream error', { status: 503 });
      }) as unknown as typeof fetch,
    });
    await expect(
      client5xx.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({ code: 'server_error' });
    expect(count5xx).toBe(3);

    // Timeout
    const timeoutClient = new GroqApiClient({
      apiKey: 'gsk_test_timeout_key',
      maxRetries: 0,
      connectTimeoutMs: 50,
      requestTimeoutMs: 100,
      fetchImpl: ((_url: string | URL | Request, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as unknown as typeof fetch,
    });
    await expect(
      timeoutClient.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({ code: 'timeout' });

    // Connection failure
    const netClient = new GroqApiClient({
      apiKey: 'gsk_test_conn_key',
      maxRetries: 1,
      sleepMs: async () => undefined,
      fetchImpl: (async () => {
        throw new TypeError('connect ECONNREFUSED 127.0.0.1');
      }) as unknown as typeof fetch,
    });
    await expect(
      netClient.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({ code: 'network_error' });

    // Malformed JSON and missing fields strictly rejected
    expect(() =>
      parseGroqChatCompletionResponse(
        { choices: [{ message: { content: '{not-valid-json' } }] },
        DEFAULT_GROQ_MODEL,
        10,
      ),
    ).toThrow(/not valid JSON/i);

    expect(() =>
      parseGroqChatCompletionResponse(
        { choices: [{ message: { content: JSON.stringify({ drafts: [{ prospect_id: 'biz_1' }] }) } }] },
        DEFAULT_GROQ_MODEL,
        10,
      ),
    ).toThrow(/schema validation|did not match/i);

    // Invalid fact_id & unsupported claims rejected by router + claim gate
    const hallucinatingGroq: AiProviderAdapter = {
      id: 'groq',
      model: DEFAULT_GROQ_MODEL,
      async generateBatchDrafts() {
        return {
          model: DEFAULT_GROQ_MODEL,
          latencyMs: 10,
          usage: { inputTokens: 10, outputTokens: 10, cachedTokens: 0 },
          drafts: [
            {
              prospect_id: 'biz_groq_1',
              subject: 'Quick note',
              opener: { text: 'Fabricated fact text', fact_id: 'nonexistent_fact' },
              bridge: { text: 'Bridge text', fact_id: 'fact_1' },
              claims: [{ slot: 'opener', claim_text: 'Fabricated claim', fact_id: 'nonexistent_fact' }],
            },
          ],
        };
      },
    };
    const hallucinatedRoute = await routeProspectDrafts({
      cards: [buildCard()],
      styleSamples: [],
      provider: hallucinatingGroq,
      aiEnabled: true,
    });
    expect(hallucinatedRoute.outcomes[0]!.source).toBe('template_fallback');
    expect(hallucinatedRoute.outcomes[0]!.result.claims.every((c) => c.fact_id === 'fact_1')).toBe(
      true,
    );

    const claimGate = validateDraftClaims({
      claims: [{ id: 'c1', claimText: 'Unsupported stat', factId: 'nonexistent_fact', humanApproved: true }],
      facts: [],
      bodyText: 'You are losing customers every day.',
      nowIso: '2026-11-27T00:00:00.000Z',
    });
    expect(claimGate.valid).toBe(false);

    // In-flight cancellation aborts immediately without cascading into fallback providers
    const ac = new AbortController();
    const afterAbortProvider = vi.fn();
    const abortingProvider: AiProviderAdapter = {
      id: 'gemini',
      model: 'gemini-2.5-flash-lite',
      async generateBatchDrafts(req) {
        ac.abort();
        expect(req.signal?.aborted).toBe(true);
        throw new Error('aborted');
      },
    };
    await expect(
      routeProspectDrafts({
        cards: [buildCard()],
        styleSamples: [],
        provider: abortingProvider,
        providers: [
          abortingProvider,
          {
            id: 'groq',
            model: DEFAULT_GROQ_MODEL,
            async generateBatchDrafts() {
              afterAbortProvider();
              throw new Error('must not run');
            },
          },
        ],
        aiEnabled: true,
        signal: ac.signal,
      }),
    ).rejects.toThrow(/aborted|cancelled/i);
    expect(afterAbortProvider).not.toHaveBeenCalled();

    // API key redaction in logs
    const loggedLines: string[] = [];
    const logger = createLogger(
      { name: 'groq-secret-test', level: 'info' },
      new Writable({
        write(chunk, _enc, cb) {
          loggedLines.push(chunk.toString('utf8'));
          cb();
        },
      }),
    );
    const sampleSecret = 'gsk_TestLeakGuardSecret1234567890';
    logger.error({ groqApiKey: sampleSecret, headers: { Authorization: `Bearer ${sampleSecret}` } }, `Failed with ${sampleSecret}`);
    const joinedLog = loggedLines.join('');
    expect(joinedLog).not.toContain(sampleSecret);
    expect(joinedLog).toContain('[REDACTED]');
  });

  it('encrypts Groq secret via safeStorage, preserves DB integrity without duplicate drafts during fallback', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    openDbs.push(db);
    runMigrations(db);

    const vault = new MainSecretVault(new SecretRepository(db));
    const secretVal = 'gsk_VaultRoundTripSecret987654';
    vault.setGroqApiKey(secretVal);
    expect(vault.hasGroqApiKey()).toBe(true);
    expect(vault.getGroqApiKey()).toBe(secretVal);

    // Raw encrypted blob in SQLite must never contain plaintext key
    const secretRow = db
      .prepare<[string], { encrypted_blob: Buffer }>(
        'SELECT encrypted_blob FROM app_secret WHERE key = ?',
      )
      .get('ai_groq_api_key')!;
    expect(secretRow.encrypted_blob.toString('utf8')).not.toBe(secretVal);

    const settingRepo = new SettingRepository(db);
    settingRepo.updateProfile({
      yourName: 'Alex Kumar',
      businessName: 'BrightWeb Desk',
      physicalAddress: '42 MG Road, Coimbatore 641001',
      phone: '+91 422 200 1000',
      email: 'alex@brightweb-test.com',
      emailSignature: 'Best,\nAlex',
      writingTone: 'consultative',
      defaultLanguage: 'en',
      writingStyleSamples: [],
    });
    settingRepo.updateGroqSettings({ enabled: true, model: DEFAULT_GROQ_MODEL });
    settingRepo.updateAiSettingsMeta({ provider: 'gemini', model: 'gemini-2.5-flash-lite' });
    // Store mock Gemini key so chain runs Gemini -> Groq
    vault.setGeminiApiKey('AIzaMockPrimaryKey12345');

    const bizRepo = new BusinessRepository(db);
    db.prepare(
      `INSERT INTO business (id, display_name, name_norm, category_code, city, country_code, status, do_not_contact, created_at, updated_at)
       VALUES ('biz_groq_db', 'Pearl Dental Studio', 'pearl dental studio', 'dental', 'Coimbatore', 'IN', 'discovered', 0, '2026-11-27T00:00:00Z', '2026-11-27T00:00:00Z')`,
    ).run();
    const evId = 'ev_groq_db_1';
    db.prepare(
      `INSERT INTO evidence (id, business_id, kind, url, observed_at, value_json, collector_version)
       VALUES (?, 'biz_groq_db', 'osm_tag', NULL, '2026-11-27T00:00:00Z', '{}', '0.3.0')`,
    ).run(evId);
    const factId = 'fact_groq_db_1';
    db.prepare(
      `INSERT INTO fact (id, business_id, key, value_json, status, evidence_ids_json, confirmed_by, source_rank, created_at)
       VALUES (?, 'biz_groq_db', 'no_website_found_in_checked_sources', 'true', 'verified', '["ev_groq_db_1"]', 'human', 1, '2026-11-27T00:00:00Z')`,
    ).run(factId);
    new ServiceRepository(db).create({
      code: 'web_basic',
      name: 'Basic Clinic Site',
      description: 'Responsive website',
      portfolioUrls: [],
      active: true,
    });
    void bizRepo;

    const mockFetch: typeof fetch = async (url) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return new Response('rate limit', { status: 429 });
      }
      if (String(url).includes('api.groq.com')) {
        return new Response(
          JSON.stringify(makeGroqSuccessPayload('biz_groq_db', factId)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${String(url)}`);
    };

    const runner = new MainDraftRunner(db, vault, undefined, undefined, mockFetch);
    const summary = await runner.generateForBusiness({ businessId: 'biz_groq_db' });
    expect(summary.drafts).toHaveLength(1);
    const draftCount = db.prepare<[], { cnt: number }>('SELECT COUNT(*) AS cnt FROM draft').get()!.cnt;
    expect(draftCount).toBe(1);
    const conclusion = db
      .prepare<[], { provider: string; model: string }>('SELECT provider, model FROM ai_conclusion')
      .get()!;
    expect(conclusion.provider).toBe('groq');
    expect(conclusion.model).toBe(DEFAULT_GROQ_MODEL);

    vault.clearGroqApiKey();
    expect(vault.hasGroqApiKey()).toBe(false);
    expect(vault.getGroqApiKey()).toBeNull();
  });

  it('classifies Gemini 400/404 via governor as non-retryable invalid_model, fast-fails 429 to Groq, and supports llama-3.1-8b-instant + 3s Retry-After cap', async () => {
    const db = openDatabase({ dbPath: ':memory:' });
    openDbs.push(db);
    runMigrations(db);

    const quotaRepo = new QuotaRepository(db);
    const sleeps: number[] = [];
    const governor404 = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch,
      sleepMs: async (ms) => {
        sleeps.push(ms);
      },
    });
    const gemini404 = new GeminiApiClient({
      apiKey: 'AIzaMockKey123456',
      model: 'gemini-nonexistent',
      governor: governor404,
    });
    await expect(
      gemini404.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({
      code: 'invalid_model',
      status: 404,
      retryable: false,
    });

    const governor400 = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: (async () => new Response('bad request', { status: 400 })) as unknown as typeof fetch,
      sleepMs: async (ms) => {
        sleeps.push(ms);
      },
    });
    const gemini400 = new GeminiApiClient({
      apiKey: 'AIzaMockKey123456',
      governor: governor400,
    });
    await expect(
      gemini400.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({
      code: 'invalid_model',
      status: 400,
      retryable: false,
    });

    // Gemini 429 via governor fails fast (no 60s sleep) and fails over to Groq llama-3.1-8b-instant
    const governor429 = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: (async () =>
        new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '60' },
        })) as unknown as typeof fetch,
      sleepMs: async (ms) => {
        sleeps.push(ms);
      },
    });
    const gemini429 = new GeminiApiClient({
      apiKey: 'AIzaMockKey123456',
      governor: governor429,
    });
    expect(isSupportedGroqModel(GROQ_FAST_MODEL)).toBe(true);
    expect(SUPPORTED_GROQ_MODELS).toContain('llama-3.1-8b-instant');

    const groqFast = new GroqApiClient({
      apiKey: 'gsk_mock_fast_model_key',
      model: GROQ_FAST_MODEL,
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body)) as { model: string };
        expect(parsed.model).toBe('llama-3.1-8b-instant');
        return new Response(JSON.stringify(makeGroqSuccessPayload()), { status: 200 });
      }) as unknown as typeof fetch,
      sleepMs: async () => undefined,
    });

    const failover = await routeProspectDrafts({
      cards: [buildCard()],
      styleSamples: [],
      provider: gemini429,
      providers: [gemini429, groqFast],
      aiEnabled: true,
    });
    expect(failover.outcomes[0]!.source).toBe('cloud_groq');
    expect(failover.outcomes[0]!.modelUsed).toBe('llama-3.1-8b-instant');
    expect(sleeps.some((ms) => ms >= 60_000)).toBe(false);

    // Groq Retry-After > 3000ms fails fast with rate_limit instead of sleeping
    const groqLongSleeps: number[] = [];
    const groqLongRetryAfter = new GroqApiClient({
      apiKey: 'gsk_mock_long_retry_key',
      maxRetries: 2,
      sleepMs: async (ms) => {
        groqLongSleeps.push(ms);
      },
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
          status: 429,
          headers: { 'Retry-After': '5' },
        })) as unknown as typeof fetch,
    });
    await expect(
      groqLongRetryAfter.generateBatchDrafts({ cards: [buildCard()], styleSamples: [] }),
    ).rejects.toMatchObject({
      code: 'rate_limit',
      status: 429,
      retryAfterMs: 5000,
    });
    expect(groqLongSleeps).toEqual([]);
  });
});
