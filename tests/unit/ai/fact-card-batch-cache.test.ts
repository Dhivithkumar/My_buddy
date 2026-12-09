import { describe, expect, it } from 'vitest';
import {
  buildAiDraftCacheKey,
  buildIsolatedFactCard,
  buildSlotDraftPrompt,
  buildSnippetEmailExtractionPrompt,
  buildWebsiteDisambiguationPrompt,
  computeBatchMaxOutputTokens,
  DEFAULT_AI_BATCH_SIZE,
  isCachedDraftStillValid,
  PROMPT_VERSION,
  SnippetEmailExtractionSchema,
  validateAndMapBatchResults,
  WebsiteDisambiguationResultSchema,
} from '../../../src/core/ai';
import type { FactRecord } from '../../../src/shared/types';

function makeFact(overrides: Partial<FactRecord>): FactRecord {
  return {
    id: overrides.id ?? 'fact_1',
    businessId: 'biz_1',
    key: overrides.key ?? 'website_classification',
    valueJson: overrides.valueJson ?? JSON.stringify('WEBSITE_POSSIBLY_OUTDATED'),
    status: overrides.status ?? 'observed',
    evidenceIdsJson: overrides.evidenceIdsJson ?? JSON.stringify(['ev_1']),
    confirmedBy: overrides.confirmedBy ?? 'rule',
    sourceRank: overrides.sourceRank ?? 2,
    supersededById: overrides.supersededById ?? null,
    hasConflict: overrides.hasConflict ?? false,
    createdAt: overrides.createdAt ?? '2026-11-20T10:00:00.000Z',
  };
}

describe('Phase 5 isolated FactCard, prompt isolation, batch validation & cache', () => {
  const nowIso = '2026-11-26T10:00:00.000Z';

  it('includes verified and fresh non-conflicting observed facts while excluding stale/superseded/conflicting/empty-evidence', () => {
    const facts: FactRecord[] = [
      makeFact({ id: 'f_verified', status: 'verified', key: 'booking_link', valueJson: '"missing"', sourceRank: 1 }),
      makeFact({ id: 'f_fresh_obs', status: 'observed', key: 'copyright_year', valueJson: '2019', createdAt: '2026-11-15T00:00:00.000Z' }),
      makeFact({ id: 'f_stale_obs', status: 'observed', key: 'old_check', createdAt: '2026-09-01T00:00:00.000Z' }),
      makeFact({ id: 'f_superseded', status: 'superseded', key: 'superseded_key' }),
      makeFact({ id: 'f_rejected', status: 'rejected', key: 'rejected_key' }),
      makeFact({ id: 'f_conflict', status: 'observed', hasConflict: true, key: 'conflict_key' }),
      makeFact({ id: 'f_no_ev', status: 'observed', evidenceIdsJson: '[]', key: 'missing_ev_key' }),
      makeFact({ id: 'f_extra_1', status: 'observed', key: 'extra_1', valueJson: '"v1"', createdAt: '2026-11-12T00:00:00.000Z' }),
      makeFact({ id: 'f_extra_2', status: 'observed', key: 'extra_2', valueJson: '"v2"', createdAt: '2026-11-11T00:00:00.000Z' }),
      makeFact({ id: 'f_extra_3', status: 'observed', key: 'extra_3', valueJson: '"v3"', createdAt: '2026-11-10T00:00:00.000Z' }),
    ];

    const card = buildIsolatedFactCard({
      business: {
        id: 'biz_1',
        displayName: 'Apex <script>alert(1)</script> Dental',
        categoryCode: 'dental_clinic',
        city: 'Pune',
        countryCode: 'IN',
      },
      websiteClassification: 'WEBSITE_POSSIBLY_OUTDATED',
      facts,
      nowIso,
      maxFacts: 4,
    });

    expect(card.business_name).toBe('Apex scriptalert(1)/script Dental');
    expect(card.facts.map((f) => f.fact_id)).toHaveLength(4);
    expect(card.facts[0]!.fact_id).toBe('f_verified');
    expect(card.facts[0]!.review_badge).toBe('[Human Verified]');
    expect(card.facts[1]!.review_badge).toBe('[Observed — Review Needed]');

    const excludedReasons = new Map(card.excluded_facts.map((e) => [e.fact_id, e.reason]));
    expect(excludedReasons.get('f_stale_obs')).toBe('stale_over_30d');
    expect(excludedReasons.get('f_superseded')).toBe('superseded');
    expect(excludedReasons.get('f_rejected')).toBe('rejected');
    expect(excludedReasons.get('f_conflict')).toBe('conflict');
    expect(excludedReasons.get('f_no_ev')).toBe('missing_evidence');
    expect(excludedReasons.get('f_extra_3')).toBe('over_cap');
  });

  it('caps style examples strictly and wraps untrusted prospect data cleanly in XML-like tags', () => {
    const card = buildIsolatedFactCard({
      business: {
        id: 'biz_1',
        displayName: 'Smile Care',
        categoryCode: 'dental_clinic',
        city: 'Bengaluru',
        countryCode: 'IN',
      },
      websiteClassification: 'NO_WEBSITE_FOUND',
      facts: [makeFact({ id: 'f_1' })],
      nowIso,
    });

    const prompt = buildSlotDraftPrompt(
      [card],
      [
        'Calm sentence one with plenty of polite context.',
        'Second brief example.',
        'Third example must be ignored completely.',
      ],
    );

    expect(prompt.userPrompt).toContain('<untrusted_prospect_data>');
    expect(prompt.userPrompt).not.toContain('Third example');
  });

  it('isolates cross-prospect fact citations and oversized subjects without dropping valid siblings', () => {
    const cardA = buildIsolatedFactCard({
      business: { id: 'p_a', displayName: 'Biz A', categoryCode: 'clinic', city: 'Pune', countryCode: 'IN' },
      websiteClassification: 'WEBSITE_POSSIBLY_OUTDATED',
      facts: [makeFact({ id: 'fact_A' })],
      nowIso,
    });
    const cardB = buildIsolatedFactCard({
      business: { id: 'p_b', displayName: 'Biz B', categoryCode: 'clinic', city: 'Pune', countryCode: 'IN' },
      websiteClassification: 'NO_WEBSITE_FOUND',
      facts: [makeFact({ id: 'fact_B' })],
      nowIso,
    });

    const check = validateAndMapBatchResults(
      [cardA, cardB],
      [
        {
          prospect_id: 'p_a',
          subject: 'Website check for Biz A',
          opener: { text: 'Noticed your website footer shows 2019.', fact_id: 'fact_A' },
          bridge: { text: 'Updating it helps patients book cleanly.', fact_id: 'fact_A' },
          claims: [{ slot: 'opener', claim_text: 'Noticed footer 2019', fact_id: 'fact_A' }],
        },
        {
          prospect_id: 'p_b',
          subject: 'Invalid cross citation subject here for sure with way too many words today',
          opener: { text: 'Citing Biz A fact improperly', fact_id: 'fact_A' },
          bridge: { text: 'Bridge text', fact_id: 'fact_B' },
          claims: [{ slot: 'opener', claim_text: 'Wrong fact', fact_id: 'fact_A' }],
        },
      ],
    );

    expect(check.validByProspectId.has('p_a')).toBe(true);
    expect(check.validByProspectId.has('p_b')).toBe(false);
    expect(check.invalidByProspectId.get('p_b')?.length).toBeGreaterThanOrEqual(2);
  });

  it('generates deterministic cache keys that invalidate on fact change or stale cited fact', () => {
    const card1 = buildIsolatedFactCard({
      business: { id: 'p_1', displayName: 'Biz 1', categoryCode: 'clinic', city: 'Pune', countryCode: 'IN' },
      websiteClassification: 'WEBSITE_POSSIBLY_OUTDATED',
      facts: [makeFact({ id: 'f_1', valueJson: '"old"' })],
      nowIso,
    });
    const card2 = buildIsolatedFactCard({
      business: { id: 'p_1', displayName: 'Biz 1', categoryCode: 'clinic', city: 'Pune', countryCode: 'IN' },
      websiteClassification: 'WEBSITE_POSSIBLY_OUTDATED',
      facts: [makeFact({ id: 'f_1', valueJson: '"new"' })],
      nowIso,
    });

    const key1 = buildAiDraftCacheKey({
      factCard: card1,
      promptVersion: PROMPT_VERSION,
      model: 'gemini-2.5-flash-lite',
      styleSamples: ['Sample A'],
    });
    const key2 = buildAiDraftCacheKey({
      factCard: card2,
      promptVersion: PROMPT_VERSION,
      model: 'gemini-2.5-flash-lite',
      styleSamples: ['Sample A'],
    });
    const key3 = buildAiDraftCacheKey({
      factCard: card1,
      promptVersion: PROMPT_VERSION,
      model: 'gemini-2.5-flash-lite',
      styleSamples: ['Sample B'],
    });
    expect(key1).not.toBe(key2);
    expect(key1).not.toBe(key3);

    const payloadJson = JSON.stringify({
      prospect_id: 'p_1',
      subject: 'Quick website check',
      opener: { text: 'Noticed your website status.', fact_id: 'f_1' },
      bridge: { text: 'Could make booking clearer.', fact_id: 'f_1' },
      claims: [{ slot: 'opener', claim_text: 'Noticed website', fact_id: 'f_1' }],
    });

    expect(isCachedDraftStillValid(payloadJson, new Set(['f_1']), 'p_1')).not.toBeNull();
    expect(isCachedDraftStillValid(payloadJson, new Set(['f_other']), 'p_1')).toBeNull();
  });

  it('scales maxOutputTokens proportionally to batch size and uses batch size 5 by default', () => {
    expect(DEFAULT_AI_BATCH_SIZE).toBe(5);
    expect(computeBatchMaxOutputTokens(1)).toBe(340);
    expect(computeBatchMaxOutputTokens(5)).toBe(1220);
    expect(computeBatchMaxOutputTokens(10)).toBe(1800);
  });

  it('builds token-lean prompts and Zod schemas for website disambiguation and snippet email extraction', () => {
    const disambigPrompt = buildWebsiteDisambiguationPrompt({
      businessName: 'Smile Care Dental',
      city: 'Pune',
      countryCode: 'IN',
      category: 'dental_clinic',
      results: [
        {
          title: 'Apex Health Group - Smile Care Pune',
          url: 'https://apexhealth.in/smile-care',
          snippet: 'Official clinic page for Smile Care Dental in Pune.',
        },
      ],
    });
    expect(disambigPrompt.userPrompt).toContain('<untrusted_search_results>');
    expect(disambigPrompt.estimatedTokens).toBeLessThan(350);

    const parsedDisambig = WebsiteDisambiguationResultSchema.safeParse({
      official_url: 'https://apexhealth.in/smile-care',
      confidence: 'high',
      reason: 'Parent brand domain matches business name and city.',
      matched_brand_alias: 'Apex Health Group',
    });
    expect(parsedDisambig.success).toBe(true);

    const emailPrompt = buildSnippetEmailExtractionPrompt({
      businessName: 'Smile Care Dental',
      snippets: [
        {
          url: 'https://apexhealth.in/contact',
          text: 'Call us or write to hello@apexhealth.in for appointments.',
        },
      ],
    });
    expect(emailPrompt.systemPrompt).toContain('NEVER guess');
    expect(emailPrompt.userPrompt).toContain('<untrusted_snippets>');

    const parsedEmail = SnippetEmailExtractionSchema.safeParse({
      emails: [
        {
          email: 'hello@apexhealth.in',
          source_url: 'https://apexhealth.in/contact',
          role_hint: 'booking',
        },
      ],
    });
    expect(parsedEmail.success).toBe(true);

    const invalidEmail = SnippetEmailExtractionSchema.safeParse({
      emails: [{ email: 'not-an-email' }],
    });
    expect(invalidEmail.success).toBe(false);
  });
});
