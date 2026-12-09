import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndValidateCategories } from '../../../src/core/catalog/category-loader';
import { loadAllPlaybooks } from '../../../src/core/catalog/playbook-loader';
import { evaluateBusinessOpportunities } from '../../../src/core/opportunity/engine';
import type {
  OpportunityEvidenceInput,
  OpportunityFactInput,
} from '../../../src/core/opportunity/types';
import type { PlaybookRecord, ServiceRecord } from '../../../src/shared/schemas';

const DATA_DIR = path.resolve(__dirname, '../../../data');
const CATEGORIES_JSON = fs.readFileSync(path.join(DATA_DIR, 'categories.json'), 'utf8');

function loadWorkspaceBundle(services: ServiceRecord[] = []): PlaybookRecord[] {
  const playbooksDir = path.join(DATA_DIR, 'playbooks');
  const rawFiles: Record<string, string> = {};
  for (const f of fs.readdirSync(playbooksDir).filter((name) => name.endsWith('.json'))) {
    rawFiles[f] = fs.readFileSync(path.join(playbooksDir, f), 'utf8');
  }
  const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
  const bundle = loadAllPlaybooks(rawFiles, CATEGORIES_JSON, services);
  expect(bundle.errors).toEqual([]);
  return bundle.playbooks.map((p, idx) => ({
    id: `PB_${idx}`,
    categoryCode: p.rules.categoryCode,
    version: p.rules.version,
    rules: p.rules,
    validationErrors: [],
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
  }));
}

function makeService(code: string, active = true): ServiceRecord {
  return {
    id: `SVC_${code}`,
    code,
    name: code,
    description: 'Catalog service',
    priceFrom: 15000,
    portfolioUrls: [],
    active,
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
  };
}

describe('Phase 4 Opportunity Engine (unit)', () => {
  it('assigns high confidence only with >=2 independent observed facts and zero contradictions', () => {
    const playbooks = loadWorkspaceBundle();
    const dentalPb = playbooks.find((p) => p.categoryCode === 'dental')!;

    const evidence: OpportunityEvidenceInput[] = [
      { id: 'E1', kind: 'http_check', url: 'https://smileclinic.example', observedAt: '2026-11-26T10:00:00Z' },
      { id: 'E2', kind: 'html_signal', url: 'https://smileclinic.example', observedAt: '2026-11-26T10:00:01Z' },
    ];
    const activeFacts: OpportunityFactInput[] = [
      {
        id: 'F1',
        key: 'official_website_url',
        valueJson: JSON.stringify('https://smileclinic.example'),
        status: 'verified',
        evidenceIds: ['E1'],
        confirmedBy: 'rule',
        sourceRank: 2,
        hasConflict: false,
        createdAt: '2026-11-26T10:00:00Z',
      },
      {
        id: 'F2',
        key: 'has_booking_widget',
        valueJson: JSON.stringify(false),
        status: 'observed',
        evidenceIds: ['E2'],
        confirmedBy: 'rule',
        sourceRank: 2,
        hasConflict: false,
        createdAt: '2026-11-26T10:00:01Z',
      },
      {
        id: 'F3',
        key: 'outdated_signals_count',
        valueJson: JSON.stringify(0),
        status: 'observed',
        evidenceIds: ['E1'],
        confirmedBy: 'rule',
        sourceRank: 3,
        hasConflict: false,
        createdAt: '2026-11-26T10:00:01Z',
      },
    ];

    const res = evaluateBusinessOpportunities({
      business: {
        businessId: 'B1',
        displayName: 'Smile Dental Clinic',
        categoryCode: 'dental',
        city: 'Sample City',
        state: 'Sample State',
        countryCode: 'IN',
        addressJson: JSON.stringify({ street: 'Main Road', postcode: '600001' }),
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        usableContactCount: 1,
        hasOfficialWebsiteVerified: true,
      },
      playbook: dentalPb,
      activeServices: [],
      activeFacts,
      evidence,
    });

    const noBooking = res.opportunities.find((o) => o.code === 'dental_no_booking');
    expect(noBooking).toBeDefined();
    expect(noBooking?.confidence).toBe('high');
    expect(noBooking?.inferred).toBe(false);
    expect(noBooking?.evidenceFactIds).toContain('F1');
    expect(noBooking?.evidenceFactIds).toContain('F2');
    // Missing site & outdated mobile rules must NOT fire for an up-to-date confirmed site
    expect(res.opportunities.some((o) => o.code === 'dental_missing_site')).toBe(false);
    expect(res.opportunities.some((o) => o.code === 'dental_mobile_refresh')).toBe(false);
  });

  it('assigns medium confidence for 1 fact and low inferred ("Possible need") for category-only', () => {
    const playbooks = loadWorkspaceBundle();
    const dentalPb = playbooks.find((p) => p.categoryCode === 'dental')!;

    // 1 fact -> medium confidence
    const medRes = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_MED',
        displayName: 'Care Dental',
        categoryCode: 'dental',
        city: null,
        state: null,
        countryCode: 'IN',
        addressJson: '{}',
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        usableContactCount: 0,
        hasOfficialWebsiteVerified: true,
      },
      playbook: dentalPb,
      activeServices: [],
      activeFacts: [
        {
          id: 'F_ONLY',
          key: 'has_booking_widget',
          valueJson: 'false',
          status: 'observed',
          evidenceIds: ['E_ONLY'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
      ],
      evidence: [{ id: 'E_ONLY', kind: 'html_signal', url: 'https://care.example', observedAt: '2026-11-26T10:00:00Z' }],
    });
    const noBook = medRes.opportunities.find((o) => o.code === 'dental_no_booking');
    expect(noBook?.confidence).toBe('med');
    expect(noBook?.inferred).toBe(false);
    expect(noBook?.missingInfo.some((m) => m.field === 'official_website_url')).toBe(true);

    // 0 facts -> low inferred ("Possible need")
    const lowRes = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_LOW',
        displayName: 'Unchecked Dental Clinic',
        categoryCode: 'dental',
        city: null,
        state: null,
        countryCode: 'IN',
        addressJson: '{}',
        websiteClassification: null,
        usableContactCount: 0,
        hasOfficialWebsiteVerified: false,
      },
      playbook: dentalPb,
      activeServices: [],
      activeFacts: [],
      evidence: [],
    });
    expect(lowRes.opportunities).toHaveLength(1);
    expect(lowRes.opportunities[0]?.inferred).toBe(true);
    expect(lowRes.opportunities[0]?.confidence).toBe('low');
    expect(lowRes.opportunities[0]?.title).toMatch(/^Possible need:/);
    expect(lowRes.opportunities[0]?.missingInfo.length).toBeGreaterThanOrEqual(2);
  });

  it('prevents inflation from duplicate evidence, ignores rejected/superseded facts, and caps contradictory facts', () => {
    const playbooks = loadWorkspaceBundle();
    const dentalPb = playbooks.find((p) => p.categoryCode === 'dental')!;

    // Two facts pointing strictly to ONE single shared evidence ID -> capped at 1 independent fact ('med')
    const dupRes = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_DUP',
        displayName: 'Dup Evidence Dental',
        categoryCode: 'dental',
        city: 'City',
        state: 'State',
        countryCode: 'IN',
        addressJson: JSON.stringify({ street: 'St' }),
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        usableContactCount: 1,
        hasOfficialWebsiteVerified: true,
      },
      playbook: dentalPb,
      activeServices: [],
      activeFacts: [
        {
          id: 'F1',
          key: 'official_website_url',
          valueJson: '"https://dup.example"',
          status: 'observed',
          evidenceIds: ['E_SHARED'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
        {
          id: 'F2',
          key: 'has_booking_widget',
          valueJson: 'false',
          status: 'observed',
          evidenceIds: ['E_SHARED'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
        // Rejected and superseded facts must NEVER count
        {
          id: 'F_REJ',
          key: 'outdated_signals_count',
          valueJson: '3',
          status: 'rejected',
          evidenceIds: ['E_REJ'],
          confirmedBy: 'human',
          sourceRank: 1,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
        {
          id: 'F_SUP',
          key: 'outdated_signals_count',
          valueJson: '2',
          status: 'superseded',
          evidenceIds: ['E_SUP'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
      ],
      evidence: [
        { id: 'E_SHARED', kind: 'html_signal', url: 'https://dup.example', observedAt: '2026-11-26T10:00:00Z' },
      ],
    });

    const dupBooking = dupRes.opportunities.find((o) => o.code === 'dental_no_booking');
    expect(dupBooking?.confidence).toBe('med');
    expect(dupRes.opportunities.some((o) => o.code === 'dental_mobile_refresh')).toBe(false);

    // Contradiction / conflict flag blocks high confidence even with 2 distinct evidence IDs
    const conflictRes = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_CONFLICT',
        displayName: 'Conflict Dental',
        categoryCode: 'dental',
        city: 'City',
        state: 'State',
        countryCode: 'IN',
        addressJson: JSON.stringify({ street: 'St' }),
        websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
        usableContactCount: 1,
        hasOfficialWebsiteVerified: true,
      },
      playbook: dentalPb,
      activeServices: [],
      activeFacts: [
        {
          id: 'FC1',
          key: 'official_website_url',
          valueJson: '"https://conflict.example"',
          status: 'observed',
          evidenceIds: ['E_A'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
        {
          id: 'FC2',
          key: 'has_booking_widget',
          valueJson: 'false',
          status: 'observed',
          evidenceIds: ['E_B'],
          confirmedBy: 'rule',
          sourceRank: 2,
          hasConflict: true,
          createdAt: '2026-11-26T10:00:00Z',
        },
      ],
      evidence: [
        { id: 'E_A', kind: 'http_check', url: 'https://conflict.example', observedAt: '2026-11-26T10:00:00Z' },
        { id: 'E_B', kind: 'html_signal', url: 'https://conflict.example', observedAt: '2026-11-26T10:00:01Z' },
      ],
    });
    expect(conflictRes.opportunities.find((o) => o.code === 'dental_no_booking')?.confidence).toBe('med');
  });

  it('handles missing evidence, unknown category, inactive service, and identical repeat runs cleanly', () => {
    const inactiveSvc = makeService('booking_setup', false);
    const activeSvc = makeService('booking_setup', true);
    const pb = loadWorkspaceBundle([activeSvc])[0]!;

    // Unknown playbook category
    const unknownCat = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_UNK',
        displayName: 'Unknown Cat Biz',
        categoryCode: 'non_existent',
        city: null,
        state: null,
        countryCode: null,
        addressJson: '{}',
        websiteClassification: null,
        usableContactCount: 0,
        hasOfficialWebsiteVerified: false,
      },
      playbook: null,
      activeServices: [activeSvc],
      activeFacts: [],
      evidence: [],
    });
    expect(unknownCat.opportunities).toEqual([]);
    expect(unknownCat.skippedReason).toMatch(/No valid playbook/i);

    // Clone playbook binding explicit serviceCode to 'booking_setup', test inactive service skips it cleanly
    const customPb: PlaybookRecord = {
      ...pb,
      rules: {
        ...pb.rules,
        associatedServiceCodes: ['booking_setup'],
        rules: pb.rules.rules.map((r, i) => (i === 0 ? { ...r, serviceCode: 'booking_setup' } : r)),
      },
    };

    const inactiveRes = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_SVC',
        displayName: 'Test Biz',
        categoryCode: customPb.categoryCode,
        city: null,
        state: null,
        countryCode: 'IN',
        addressJson: '{}',
        websiteClassification: null,
        usableContactCount: 0,
        hasOfficialWebsiteVerified: false,
      },
      playbook: customPb,
      activeServices: [inactiveSvc],
      activeFacts: [
        // Fact missing evidenceIds is ignored as observed fact
        {
          id: 'F_NO_EV',
          key: 'website_classification',
          valueJson: '"NO_WEBSITE_FOUND"',
          status: 'observed',
          evidenceIds: [],
          confirmedBy: 'rule',
          sourceRank: 3,
          hasConflict: false,
          createdAt: '2026-11-26T10:00:00Z',
        },
      ],
      evidence: [],
    });
    expect(inactiveRes.opportunities.some((o) => o.serviceCode === 'booking_setup')).toBe(false);

    // Repeat execution determinism
    const runA = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_DET',
        displayName: 'Deterministic Biz',
        categoryCode: customPb.categoryCode,
        city: 'City',
        state: null,
        countryCode: 'IN',
        addressJson: JSON.stringify({ street: 'Road' }),
        websiteClassification: null,
        usableContactCount: 0,
        hasOfficialWebsiteVerified: false,
      },
      playbook: customPb,
      activeServices: [activeSvc],
      activeFacts: [],
      evidence: [],
    });
    const runB = evaluateBusinessOpportunities({
      business: {
        businessId: 'B_DET',
        displayName: 'Deterministic Biz',
        categoryCode: customPb.categoryCode,
        city: 'City',
        state: null,
        countryCode: 'IN',
        addressJson: JSON.stringify({ street: 'Road' }),
        websiteClassification: null,
        usableContactCount: 0,
        hasOfficialWebsiteVerified: false,
      },
      playbook: customPb,
      activeServices: [activeSvc],
      activeFacts: [],
      evidence: [],
    });
    expect(runA).toEqual(runB);
  });
});
