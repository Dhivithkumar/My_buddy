import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFoursquareParquetSql, buildOvertureParquetSql } from '../../src/core';
import {
  inspectParquetSchema,
  queryLocalParquet,
  withDuckDb,
} from '../../src/db/duckdb';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-buddy-duckdb-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('DuckDB local Parquet querying', () => {
  it('writes and queries Overture and Foursquare-shaped Parquet files with parameterized filters', async () => {
    const dir = makeTempDir();
    const ovtParquet = path.join(dir, 'overture.parquet');
    const fsqParquet = path.join(dir, 'fsq.parquet');

    await withDuckDb({ memoryLimit: '512MB', threads: 2 }, async (runQuery) => {
      await runQuery(`
        COPY (
          SELECT * FROM (VALUES
            ('ovt-1', {'primary': 'Tiruppur Dental'}, {'primary': 'dentist'}, 'dentist', ['https://dent.in'], ['+914212223344'], ['hi@dent.in'], ['ig'], [{'freeform': 'Road 1', 'locality': 'Tiruppur', 'region': 'TN', 'postcode': '641602', 'country': 'IN'}], 0.9, 'in_the_continuation_of_operation', [{'dataset': 'OpenStreetMap', 'license': 'ODbL-1.0'}], {'xmin': 77.34, 'xmax': 77.35, 'ymin': 11.10, 'ymax': 11.11}),
            ('ovt-2', {'primary': 'Closed Place'}, {'primary': 'dentist'}, 'dentist', [], [], [], [], [{'freeform': 'Road 2', 'locality': 'Tiruppur', 'region': 'TN', 'postcode': '641602', 'country': 'IN'}], 0.0, 'permanently_closed', [{'dataset': 'Meta', 'license': 'CDLA-Permissive-2.0'}], {'xmin': 77.34, 'xmax': 77.35, 'ymin': 11.10, 'ymax': 11.11}),
            ('ovt-3', {'primary': 'Austin Tacos'}, {'primary': 'restaurant'}, 'restaurant', ['https://tacos.example'], ['+15125550101'], [], [], [{'freeform': 'Congress Ave', 'locality': 'Austin', 'region': 'TX', 'postcode': '78701', 'country': 'US'}], 0.95, 'in_the_continuation_of_operation', [{'dataset': 'Meta', 'license': 'CDLA-Permissive-2.0'}], {'xmin': -97.75, 'xmax': -97.74, 'ymin': 30.26, 'ymax': 30.27})
          ) AS t(id, names, taxonomy, basic_category, websites, phones, emails, socials, addresses, confidence, operating_status, sources, bbox)
        ) TO '${ovtParquet.replace(/\\/g, '/')}' (FORMAT PARQUET)
      `);

      await runQuery(`
        COPY (
          SELECT * FROM (VALUES
            ('fsq-1', 'Manchester Auto', 53.48, -2.24, 'Deansgate', 'Manchester', 'ENG', 'M3', 'GB', '+441614960000', 'https://manauto.co.uk', NULL, NULL, NULL, NULL, ['Auto Repair'], '2020-01-01', '2026-06-01', NULL),
            ('fsq-2', 'Closed Auto', 53.48, -2.24, 'Deansgate', 'Manchester', 'ENG', 'M3', 'GB', NULL, NULL, NULL, NULL, NULL, NULL, ['Auto Repair'], '2020-01-01', '2025-01-01', '2025-02-01')
          ) AS t(fsq_place_id, name, latitude, longitude, address, locality, region, postcode, country, tel, website, email, facebook_id, instagram, twitter, fsq_category_labels, date_created, date_refreshed, date_closed)
        ) TO '${fsqParquet.replace(/\\/g, '/')}' (FORMAT PARQUET)
      `);
    });

    const cols = await inspectParquetSchema(ovtParquet);
    expect(cols.some((c) => c.columnName === 'taxonomy')).toBe(true);

    const ovtQuery = buildOvertureParquetSql(
      ovtParquet,
      {
        hasTaxonomy: true,
        hasBasicCategory: true,
        hasLegacyCategories: false,
        hasEmails: true,
        hasSocials: true,
        hasOperatingStatus: true,
        hasSources: true,
        hasBbox: true,
      },
      {
        bbox: { minLon: 77.2, maxLon: 77.5, minLat: 11.0, maxLat: 11.2 },
        categoryCodes: ['dental'],
        limit: 10,
      },
    );
    const ovtRows = await queryLocalParquet(ovtParquet, ovtQuery.sql, ovtQuery.params);
    expect(ovtRows).toHaveLength(1);
    expect(ovtRows[0]?.id).toBe('ovt-1');

    const fsqQuery = buildFoursquareParquetSql(fsqParquet, {
      countryCode: 'GB',
      categoryCodes: ['auto-workshop'],
      limit: 10,
    });
    const fsqRows = await queryLocalParquet(fsqParquet, fsqQuery.sql, fsqQuery.params);
    expect(fsqRows).toHaveLength(1);
    expect(fsqRows[0]?.fsq_place_id).toBe('fsq-1');
  });

  it('rejects missing or malformed Parquet files cleanly', async () => {
    const dir = makeTempDir();
    const missing = path.join(dir, 'does-not-exist.parquet');
    await expect(queryLocalParquet(missing, 'SELECT 1', [])).rejects.toThrow(/Parquet file not found/);

    const corrupt = path.join(dir, 'corrupt.parquet');
    fs.writeFileSync(corrupt, 'not-a-parquet-file');
    await expect(inspectParquetSchema(corrupt)).rejects.toThrow();
  });
});
