import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../../src/db/client';
import { runMigrations } from '../../../src/db/migrate';
import { QuotaRepository } from '../../../src/db/repo/quota-repo';
import { SecretRepository } from '../../../src/db/repo/secret-repo';
import { SettingRepository } from '../../../src/db/repo/setting-repo';
import { GROQ_FAST_MODEL } from '../../../src/main/ai/groq-client';
import {
  disambiguateWebsiteWithAi,
  extractSnippetEmailsWithAi,
  MainQualificationAiHelper,
} from '../../../src/main/ai/qualification-helper';
import { MainSecretVault } from '../../../src/main/gmail/token-store';
import { GlobalRateGovernor } from '../../../src/worker/governor';

vi.mock('../../../src/main/secrets', () => ({
  isSecretStorageAvailable: () => true,
  encryptSecret: (plaintext: string) => Buffer.from(`MOCK_ENC:${plaintext}`, 'utf8'),
  decryptSecret: (blob: Buffer) => {
    const raw = blob.toString('utf8');
    return raw.startsWith('MOCK_ENC:') ? raw.slice('MOCK_ENC:'.length) : raw;
  },
}));

function setupTestDb() {
  const db = openDatabase({ dbPath: ':memory:' });
  runMigrations(db);
  const secretVault = new MainSecretVault(new SecretRepository(db));
  const settingRepo = new SettingRepository(db);
  const quotaRepo = new QuotaRepository(db);
  return { db, secretVault, settingRepo, quotaRepo };
}

function makeGroqJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 45, completion_tokens: 20 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function makeGeminiJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
      usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 25 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('MainQualificationAiHelper', () => {
  it('gracefully returns null when no API keys are configured', async () => {
    const { db, secretVault } = setupTestDb();
    const fetchMock = vi.fn<typeof fetch>();

    try {
      const disambig = await disambiguateWebsiteWithAi(
        { db, secretVault, fetchImpl: fetchMock },
        {
          businessName: 'Bright Smile Dental',
          city: 'Austin',
          countryCode: 'US',
          category: 'dental',
          results: [
            { title: 'Bright Smile Dental', url: 'https://brightsmile.example.com', snippet: 'Austin TX' },
          ],
        },
      );

      const emails = await extractSnippetEmailsWithAi(
        { db, secretVault, fetchImpl: fetchMock },
        {
          businessName: 'Bright Smile Dental',
          snippets: [{ url: 'https://brightsmile.example.com', text: 'Email hello@brightsmile.example.com' }],
        },
      );

      expect(disambig).toBeNull();
      expect(emails).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it('returns null in template_only mode even when keys are configured', async () => {
    const { db, secretVault, settingRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    secretVault.setGeminiApiKey('AIzaTestKey1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'template_only' });
    const fetchMock = vi.fn<typeof fetch>();

    try {
      const helper = new MainQualificationAiHelper({ db, secretVault, fetchImpl: fetchMock });
      const res = await helper.disambiguateWebsiteWithAi({
        businessName: 'Acme Plumbing',
        results: [{ title: 'Acme Plumbing', url: 'https://acmeplumbing.example.com' }],
      });

      expect(res).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });

  it('uses Groq llama-3.1-8b-instant for website disambiguation and snippet email extraction', async () => {
    const { db, secretVault, settingRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'groq' });

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, body });

      if (calls.length === 1) {
        return makeGroqJsonResponse({
          official_url: 'https://kovai-dental.example.com',
          confidence: 'high',
          reason: 'Domain and city match target business.',
          matched_brand_alias: null,
        });
      }
      return makeGroqJsonResponse({
        emails: [
          {
            email: 'care@kovai-dental.example.com',
            source_url: 'https://kovai-dental.example.com/contact',
            role_hint: 'support',
          },
        ],
      });
    });

    try {
      const helper = new MainQualificationAiHelper({ db, secretVault, fetchImpl: fetchMock });
      const disambig = await helper.disambiguateWebsiteWithAi({
        businessName: 'Kovai Dental',
        city: 'Coimbatore',
        countryCode: 'IN',
        category: 'dental',
        results: [
          { title: 'Kovai Dental Clinic', url: 'https://kovai-dental.example.com', snippet: 'Coimbatore' },
        ],
      });
      const extracted = await helper.extractSnippetEmailsWithAi({
        businessName: 'Kovai Dental',
        snippets: [
          {
            url: 'https://kovai-dental.example.com/contact',
            text: 'Reach us at care@kovai-dental.example.com',
          },
        ],
      });

      expect(disambig).toEqual({
        official_url: 'https://kovai-dental.example.com',
        confidence: 'high',
        reason: 'Domain and city match target business.',
        matched_brand_alias: null,
      });
      expect(extracted).toEqual({
        emails: [
          {
            email: 'care@kovai-dental.example.com',
            source_url: 'https://kovai-dental.example.com/contact',
            role_hint: 'support',
          },
        ],
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]!.url).toContain('api.groq.com/openai/v1/chat/completions');
      expect(calls[0]!.body.model).toBe(GROQ_FAST_MODEL);
    } finally {
      db.close();
    }
  });

  it('fails over from Groq to Gemini on 429 rate limit', async () => {
    const { db, secretVault, settingRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    secretVault.setGeminiApiKey('AIzaTestKey1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'groq' });

    const calledUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);

      if (url.includes('api.groq.com')) {
        return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
          status: 429,
        });
      }
      return makeGeminiJsonResponse({
        official_url: 'https://apex-physio.example.com',
        confidence: 'medium',
        reason: 'Matched via Gemini failover.',
        matched_brand_alias: 'Apex Care',
      });
    });

    try {
      const helper = new MainQualificationAiHelper({ db, secretVault, fetchImpl: fetchMock });
      const res = await helper.disambiguateWebsiteWithAi({
        businessName: 'Apex Physio',
        results: [{ title: 'Apex Care', url: 'https://apex-physio.example.com' }],
      });

      expect(calledUrls).toHaveLength(2);
      expect(calledUrls[0]).toContain('api.groq.com');
      expect(calledUrls[1]).toContain('generativelanguage.googleapis.com');
      expect(calledUrls[1]).toContain('gemini-2.5-flash-lite');
      expect(res?.official_url).toBe('https://apex-physio.example.com');
      expect(res?.confidence).toBe('medium');
    } finally {
      db.close();
    }
  });

  it('fails over from Gemini to Groq when Gemini is primary and returns an error', async () => {
    const { db, secretVault, settingRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    secretVault.setGeminiApiKey('AIzaTestKey1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'gemini' });

    const calledUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);

      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response('Too Many Requests', { status: 429 });
      }
      return makeGroqJsonResponse({
        emails: [{ email: 'bookings@salon.example.com', source_url: null, role_hint: 'booking' }],
      });
    });

    try {
      const helper = new MainQualificationAiHelper({ db, secretVault, fetchImpl: fetchMock });
      const res = await helper.extractSnippetEmailsWithAi({
        businessName: 'Studio Salon',
        snippets: [{ text: 'Book at bookings@salon.example.com' }],
      });

      expect(calledUrls).toHaveLength(2);
      expect(calledUrls[0]).toContain('generativelanguage.googleapis.com');
      expect(calledUrls[1]).toContain('api.groq.com');
      expect(res?.emails).toHaveLength(1);
      expect(res?.emails[0]?.email).toBe('bookings@salon.example.com');
    } finally {
      db.close();
    }
  });

  it('rejects invalid Zod output and fails over cleanly without crashing', async () => {
    const { db, secretVault, settingRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    secretVault.setGeminiApiKey('AIzaTestKey1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'groq' });

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.groq.com')) {
        // Invalid schema: confidence is invalid & official_url is not a valid URL
        return makeGroqJsonResponse({
          official_url: 'not-a-url',
          confidence: 'certain',
          reason: '',
        });
      }
      // Gemini also returns invalid schema to verify null fallback without throwing
      return makeGeminiJsonResponse({ unexpected: true });
    });

    try {
      const helper = new MainQualificationAiHelper({ db, secretVault, fetchImpl: fetchMock });
      const res = await helper.disambiguateWebsiteWithAi({
        businessName: 'Test Biz',
        results: [{ title: 'Test Biz', url: 'https://testbiz.example.com' }],
      });

      expect(res).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      db.close();
    }
  });

  it('integrates with GlobalRateGovernor to check budget and record AI usage', async () => {
    const { db, secretVault, settingRepo, quotaRepo } = setupTestDb();
    secretVault.setGroqApiKey('gsk_test_key_1234567890');
    settingRepo.updateAiSettingsMeta({ provider: 'groq' });

    const governor = new GlobalRateGovernor({
      quotaRepo,
      fetchImpl: vi.fn<typeof fetch>(async () =>
        makeGroqJsonResponse({
          official_url: null,
          confidence: 'low',
          reason: 'Only directory links found.',
          matched_brand_alias: null,
        }),
      ),
    });

    const canConsumeSpy = vi.spyOn(governor, 'canConsumeAiBudget');
    const recordUsageSpy = vi.spyOn(governor, 'recordAiUsage');

    try {
      const helper = new MainQualificationAiHelper({
        db,
        secretVault,
        governor,
      });
      const res = await helper.disambiguateWebsiteWithAi({
        businessName: 'Local Bakery',
        results: [{ title: 'Yelp - Local Bakery', url: 'https://yelp.com/biz/local-bakery' }],
      });

      expect(res?.official_url).toBeNull();
      expect(res?.confidence).toBe('low');
      expect(canConsumeSpy).toHaveBeenCalledWith('groq', expect.any(Number), GROQ_FAST_MODEL);
      expect(recordUsageSpy).toHaveBeenCalledWith('groq', {
        inputTokens: 45,
        outputTokens: 20,
        model: GROQ_FAST_MODEL,
      });
    } finally {
      db.close();
    }
  });
});
