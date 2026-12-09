import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDenylistDomains, type DiscoveryRawCandidate } from '../../src/core';
import { openDatabase } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { BusinessRepository } from '../../src/db/repo/business-repo';
import { MergeRepository } from '../../src/db/repo/merge-repo';

const DENYLIST = parseDenylistDomains(
  fs.readFileSync(path.resolve(__dirname, '../../data/denylist-domains.txt'), 'utf8'),
);

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-dedup-test-'));
  tempDirs.push(dir);
  const db = openDatabase({ dbPath: path.join(dir, 'test.db') });
  runMigrations(db);
  return db;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeCandidate(overrides: Partial<DiscoveryRawCandidate>): DiscoveryRawCandidate {
  return {
    sourceCode: 'overture',
    sourceRef: 'ref-1',
    recordLicence: 'CDLA-Permissive-2.0',
    displayName: 'Alpha Dental Clinic',
    categoryCode: 'dental',
    lat: 11.1085,
    lon: 77.341,
    address: { freeform: 'Avinashi Rd', locality: 'Tiruppur', countryCode: 'IN' },
    city: 'Tiruppur',
    state: 'Tamil Nadu',
    countryCode: 'IN',
    phoneRaw: '+91 421 222 3344',
    websiteRaw: 'https://alphadental.in',
    emailRaw: null,
    notes: null,
    rawPayload: { id: overrides.sourceRef ?? 'ref-1', name: overrides.displayName ?? 'Alpha Dental Clinic' },
    ...overrides,
  };
}

describe('Ordered Deduplication & Reversible Merge', () => {
  it('applies Rule 1 (same source id), Rule 2 (phone + mismatch review), Rule 3 (domain + social exclusion), Rule 4 (geo + name), and Rule 5 (new)', () => {
    const db = createTempDb();
    try {
      const businessRepo = new BusinessRepository(db);
      const mergeRepo = new MergeRepository(db);

      // Seed initial business (Rule 5)
      const seed = businessRepo.ingestCandidatesBatch([makeCandidate({ sourceRef: 'ovt-1' })], {
        campaignId: null,
        denylistDomains: DENYLIST,
      });
      expect(seed.created).toBe(1);

      // Rule 1: Same source_id + source_ref with changed payload
      const rule1 = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceRef: 'ovt-1',
            displayName: 'Alpha Dental Clinic Updated',
            rawPayload: { id: 'ovt-1', version: 2 },
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule1.duplicatesLinked).toBe(1);
      expect(rule1.created).toBe(0);

      // Rule 2a: Same E.164 phone + similar name (>= 0.6) from different source
      const rule2Match = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'foursquare_os',
            sourceRef: 'fsq-1',
            displayName: 'Alpha Dental Care',
            websiteRaw: null,
            lat: null,
            lon: null,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule2Match.duplicatesLinked).toBe(1);

      // Rule 2b: Same E.164 phone + very different name (< 0.6) -> review queue
      const rule2Review = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'osm_overpass',
            sourceRef: 'node/888',
            displayName: 'Completely Different Bakery',
            websiteRaw: null,
            lat: null,
            lon: null,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule2Review.mergeReviewQueued).toBe(1);
      expect(mergeRepo.listCandidates('pending')).toHaveLength(1);

      // Rule 3a: Same registrable domain -> auto link
      const rule3Match = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'csv_import',
            sourceRef: 'csv-1',
            displayName: 'Alpha Smile Studio',
            phoneRaw: null,
            websiteRaw: 'http://www.alphadental.in/contact',
            lat: null,
            lon: null,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule3Match.duplicatesLinked).toBe(1);

      // Rule 3b: Shared social host (facebook.com) must NOT merge distinct businesses
      const fb1 = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'manual',
            sourceRef: 'man-fb-1',
            displayName: 'Kovai Textiles',
            phoneRaw: null,
            websiteRaw: 'https://facebook.com/kovai',
            lat: 11.2,
            lon: 77.5,
          }),
          makeCandidate({
            sourceCode: 'manual',
            sourceRef: 'man-fb-2',
            displayName: 'Coimbatore Motors',
            phoneRaw: null,
            websiteRaw: 'https://facebook.com/kovai',
            lat: 11.3,
            lon: 77.6,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(fb1.created).toBe(2);

      // Rule 4a: Name similarity >= 0.88 within 150m -> auto match
      const rule4Match = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'osm_overpass',
            sourceRef: 'node/901',
            displayName: 'Alpha Dental Clinic',
            phoneRaw: null,
            websiteRaw: null,
            lat: 11.1087,
            lon: 77.3412,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule4Match.duplicatesLinked).toBe(1);

      // Rule 4b: Name similarity between 0.75 and 0.88 within 150m -> review queue
      const rule4Review = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'osm_overpass',
            sourceRef: 'node/902',
            displayName: 'Alpha Tooth Clinic',
            phoneRaw: null,
            websiteRaw: null,
            lat: 11.1086,
            lon: 77.3411,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(rule4Review.mergeReviewQueued).toBe(1);

      // Missing coordinates must never pass Rule 4
      const missingCoords = businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'manual',
            sourceRef: 'man-nocoord',
            displayName: 'Alpha Dental Clinic',
            phoneRaw: null,
            websiteRaw: null,
            lat: null,
            lon: null,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );
      expect(missingCoords.created).toBe(1);
    } finally {
      db.close();
    }
  });

  it('performs reversible transactional merges and rejects invalid merges cleanly', () => {
    const db = createTempDb();
    try {
      const businessRepo = new BusinessRepository(db);
      const mergeRepo = new MergeRepository(db);

      businessRepo.ingestCandidatesBatch(
        [
          makeCandidate({
            sourceCode: 'overture',
            sourceRef: 'ovt-a',
            displayName: 'Royal Knitwear',
            phoneRaw: '+91 421 220 0001',
            websiteRaw: null,
            lat: 11.1085,
            lon: 77.341,
          }),
          makeCandidate({
            sourceCode: 'osm_overpass',
            sourceRef: 'node/77',
            displayName: 'Sunrise Apparels',
            phoneRaw: '+91 421 220 0001',
            websiteRaw: 'https://royalknit.in',
            lat: 11.1085,
            lon: 77.341,
          }),
        ],
        { campaignId: null, denylistDomains: DENYLIST },
      );

      const pending = mergeRepo.listCandidates('pending');
      expect(pending).toHaveLength(1);
      const candidateItem = pending[0]!;

      // Self-merge fails atomically
      expect(() =>
        mergeRepo.confirmMerge({
          winnerBusinessId: candidateItem.existing.business.id,
          loserBusinessId: candidateItem.existing.business.id,
        }),
      ).toThrow(/Cannot merge a business into itself/);

      // Confirm merge moves source links & sets merged_into_id without deleting loser
      mergeRepo.confirmMerge({
        mergeCandidateId: candidateItem.id,
        winnerBusinessId: candidateItem.existing.business.id,
        loserBusinessId: candidateItem.candidate.business.id,
      });

      const winnerAfter = businessRepo.getBusinessDetails(candidateItem.existing.business.id);
      const loserAfter = businessRepo.getById(candidateItem.candidate.business.id);
      expect(winnerAfter?.sources).toHaveLength(2);
      expect(loserAfter?.mergedIntoId).toBe(candidateItem.existing.business.id);
      expect(mergeRepo.listCandidates('pending')).toHaveLength(0);

      // Reverse merge restores original provenance & clears merged_into_id
      mergeRepo.reverseMerge(candidateItem.candidate.business.id);
      const winnerRestored = businessRepo.getBusinessDetails(candidateItem.existing.business.id);
      const loserRestored = businessRepo.getById(candidateItem.candidate.business.id);
      expect(winnerRestored?.sources).toHaveLength(1);
      expect(loserRestored?.mergedIntoId).toBeNull();
      expect(mergeRepo.listCandidates('pending')).toHaveLength(1);

      // Reject candidate
      mergeRepo.rejectCandidate(candidateItem.id);
      expect(mergeRepo.listCandidates('pending')).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
