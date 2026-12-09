import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  encodeGeohash7,
  getGeohashNeighbors,
  haversineMeters,
  normalizeBusinessName,
  normalizePhoneNumber,
  normalizeRegistrableDomain,
  parseDenylistDomains,
} from '../../src/core';

const DENYLIST = parseDenylistDomains(
  fs.readFileSync(path.resolve(__dirname, '../../data/denylist-domains.txt'), 'utf8'),
);

describe('Normalization engine', () => {
  it('normalizes business names with NFKC, punctuation removal, legal tokens, and transliteration', () => {
    expect(normalizeBusinessName('  𝐓he   Sri Murugan Dental Pvt. Ltd.  ')).toBe(
      'sri murugan dental',
    );
    expect(normalizeBusinessName('Kovai Knit Private Limited & Co.')).toBe('kovai knit co');
    expect(normalizeBusinessName('Café Crème The Shop')).toBe('cafe creme');
    expect(normalizeBusinessName('Velan Auto Store LLP')).toBe('velan auto');
    expect(normalizeBusinessName('Apex Dental Clinic Inc.')).toBe('apex dental');
    expect(normalizeBusinessName('Kovai Tech Solutions LLC')).toBe('kovai');
    expect(normalizeBusinessName('Meridian Global Services Corp.')).toBe('meridian');
    expect(normalizeBusinessName('Lumen Design Studio Group')).toBe('lumen design');
    expect(normalizeBusinessName('Global Services')).toBe('global services');
  });

  it('normalizes valid phone numbers to E.164 using country context without guessing missing countries', () => {
    expect(normalizePhoneNumber('0421 222 3344', 'IN')).toEqual({
      e164: '+914212223344',
      raw: '0421 222 3344',
    });
    expect(normalizePhoneNumber('+1 (512) 555-0101', null)).toEqual({
      e164: '+15125550101',
      raw: '+1 (512) 555-0101',
    });
    // No leading '+' and no country context -> must not guess
    expect(normalizePhoneNumber('0421 222 3344', null)).toEqual({
      e164: null,
      raw: '0421 222 3344',
    });
    // Invalid phone stays unverified
    expect(normalizePhoneNumber('12345', 'IN').e164).toBeNull();
  });

  it('extracts registrable domains and excludes denylisted social/directory hosts', () => {
    expect(normalizeRegistrableDomain('https://www.SriMuruganDental.in/book?x=1', DENYLIST)).toEqual({
      registrableDomain: 'srimurugandental.in',
      hostname: 'www.srimurugandental.in',
      isDenylisted: false,
    });
    expect(normalizeRegistrableDomain('https://www.facebook.com/myclinic', DENYLIST)).toEqual({
      registrableDomain: null,
      hostname: 'www.facebook.com',
      isDenylisted: true,
    });
    expect(normalizeRegistrableDomain('https://instagram.com/shop1', DENYLIST).isDenylisted).toBe(
      true,
    );
    expect(normalizeRegistrableDomain('https://www.justdial.com/Tiruppur/x', DENYLIST).isDenylisted).toBe(
      true,
    );
    expect(normalizeRegistrableDomain('https://kovai-dental.blogspot.com/home', DENYLIST)).toEqual({
      registrableDomain: null,
      hostname: 'kovai-dental.blogspot.com',
      isDenylisted: true,
    });
    expect(normalizeRegistrableDomain('https://studio.carrd.co/home', DENYLIST)).toEqual({
      registrableDomain: null,
      hostname: 'studio.carrd.co',
      isDenylisted: true,
    });
    expect(normalizeRegistrableDomain('https://mybrand.github.io', DENYLIST)).toEqual({
      registrableDomain: 'mybrand.github.io',
      hostname: 'mybrand.github.io',
      isDenylisted: false,
    });
    expect(normalizeRegistrableDomain('https://printer.local', DENYLIST)).toEqual({
      registrableDomain: null,
      hostname: 'printer.local',
      isDenylisted: false,
    });
  });

  it('computes geohash7, 9-cell neighbors, and Haversine distances', () => {
    const hash = encodeGeohash7(11.1085, 77.3411);
    expect(hash).toHaveLength(7);
    expect(getGeohashNeighbors(hash)).toHaveLength(9);

    const dist = haversineMeters(11.1085, 77.3411, 11.1089, 77.3414);
    expect(dist).toBeGreaterThan(30);
    expect(dist).toBeLessThan(100);
  });
});
