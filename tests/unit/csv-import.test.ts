import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { previewCsv, validateAndMapCsvRows } from '../../src/core';

const CSV_PATH = path.resolve(__dirname, '../fixtures/csv-tiruppur.csv');

describe('CSV parser and validation', () => {
  it('previews headers and rows accurately', () => {
    const raw = fs.readFileSync(CSV_PATH, 'utf8');
    const preview = previewCsv(raw, 2);
    expect(preview.headers).toContain('name');
    expect(preview.previewRows).toHaveLength(2);
    expect(preview.totalEstimatedRows).toBe(4);
  });

  it('validates required business name, coordinates, and reports row-level errors', () => {
    const raw = fs.readFileSync(CSV_PATH, 'utf8');
    const evaluation = validateAndMapCsvRows(
      raw,
      {
        businessName: 'name',
        category: 'category',
        address: 'address',
        city: 'city',
        state: 'state',
        country: 'country',
        latitude: 'lat',
        longitude: 'lon',
        website: 'website',
        phone: 'phone',
        email: 'email',
        externalSourceId: 'external_id',
        notes: 'notes',
      },
      {
        fileName: 'csv-tiruppur.csv',
        defaultCategoryCode: 'textile-manufacturing',
        defaultCountryCode: 'IN',
        attribution: 'Manual Buyer List',
      },
    );

    expect(evaluation.totalRows).toBe(4);
    expect(evaluation.validCandidates).toHaveLength(2);
    expect(evaluation.rowErrors).toHaveLength(2);
    expect(evaluation.rowErrors[0]).toEqual({ rowNumber: 3, message: 'Business name is missing' });
    expect(evaluation.rowErrors[1]?.message).toMatch(/Invalid coordinates/i);
    expect(evaluation.validCandidates[0]?.sourceCode).toBe('csv_import');
    expect(evaluation.validCandidates[0]?.recordLicence).toContain('Manual Buyer List');
  });

  it('rejects malformed unclosed quoted CSV', () => {
    expect(() => previewCsv('name,city\n"Unclosed quote,Tiruppur')).toThrow(/Malformed CSV/i);
  });
});
