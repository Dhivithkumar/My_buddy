import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildOverpassQuery,
  mapFoursquareRowToCandidate,
  mapOvertureRowToCandidate,
  parseNominatimResponse,
  parseOverpassResponse,
} from '../../src/core';

const FIXTURES = path.resolve(__dirname, '../fixtures');

describe('Discovery source adapters', () => {
  it('maps Overture v2 and legacy schemas while preserving per-row licences and dropping closed places', () => {
    const rows = JSON.parse(
      fs.readFileSync(path.join(FIXTURES, 'overture-sample.json'), 'utf8'),
    ) as Array<Record<string, unknown>>;

    const mapped = rows
      .map((row) => mapOvertureRowToCandidate(row, 'dental'))
      .filter((item): item is NonNullable<typeof item> => item !== null);

    expect(mapped).toHaveLength(2);
    expect(mapped[0]?.sourceRef).toBe('ovt-tiruppur-001');
    expect(mapped[0]?.recordLicence).toContain('ODbL-1.0');
    expect(mapped[0]?.categoryCode).toBe('dental');
    expect(mapped[1]?.sourceRef).toBe('ovt-tiruppur-002');
    expect(mapped[1]?.recordLicence).toContain('CDLA-Permissive-2.0');
    expect(mapped[1]?.categoryCode).toBe('textile-manufacturing');
  });

  it('maps Foursquare OS records, preserves Apache-2.0 licence, and drops confirmed closed rows', () => {
    const rows = JSON.parse(
      fs.readFileSync(path.join(FIXTURES, 'fsq-sample.json'), 'utf8'),
    ) as Array<Record<string, unknown>>;

    const mapped = rows
      .map((row) => mapFoursquareRowToCandidate(row, 'restaurant'))
      .filter((item): item is NonNullable<typeof item> => item !== null);

    expect(mapped).toHaveLength(1);
    expect(mapped[0]?.sourceRef).toBe('fsq-tp-101');
    expect(mapped[0]?.recordLicence).toBe('Apache-2.0');
    expect(mapped[0]?.categoryCode).toBe('restaurant');
  });

  it('builds Overpass QL queries and parses elements with raw tags, centers, and ODbL', () => {
    const query = buildOverpassQuery(
      {
        osmRelationId: 777888,
        bbox: { minLat: 11.05, maxLat: 11.18, minLon: 77.28, maxLon: 77.42 },
      },
      ['amenity=dentist', 'industrial=*'],
    );
    expect(query).toContain('[out:json][timeout:60];');
    expect(query).toContain('area(3600777888)->.searchArea;');
    expect(query).toContain('out tags center;');

    const rawOverpass = JSON.parse(
      fs.readFileSync(path.join(FIXTURES, 'overpass-tiruppur.json'), 'utf8'),
    ) as unknown;
    const parsed = parseOverpassResponse(rawOverpass, 'dental', 'IN');
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.skipped).toBe(1);
    expect(parsed.candidates[0]?.sourceRef).toBe('node/901');
    expect(parsed.candidates[1]?.sourceRef).toBe('way/5544');
    expect(parsed.candidates[1]?.lat).toBe(11.1112);
    expect(parsed.candidates[0]?.recordLicence).toBe('ODbL-1.0');
  });

  it('detects single and ambiguous Nominatim area responses', () => {
    const fixtures = JSON.parse(
      fs.readFileSync(path.join(FIXTURES, 'nominatim-tiruppur.json'), 'utf8'),
    ) as { single: unknown; ambiguous: unknown };

    const single = parseNominatimResponse(fixtures.single, 'tiruppur|tamil nadu|india');
    expect(single.ambiguous).toBe(false);
    expect(single.matches[0]?.osmRelationId).toBe(777888);
    expect(single.matches[0]?.countryCode).toBe('IN');

    const ambiguous = parseNominatimResponse(fixtures.ambiguous, 'salem||');
    expect(ambiguous.ambiguous).toBe(true);
    expect(ambiguous.matches).toHaveLength(2);
  });
});
