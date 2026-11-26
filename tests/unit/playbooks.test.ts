import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndValidateCategories } from '../../src/core/catalog/category-loader';
import {
  loadAllPlaybooks,
  parseAndValidatePlaybook,
} from '../../src/core/catalog/playbook-loader';
import type { ServiceRecord } from '../../src/shared/schemas';

const DATA_DIR = path.resolve(__dirname, '../../data');
const CATEGORIES_JSON = fs.readFileSync(path.join(DATA_DIR, 'categories.json'), 'utf8');

function readWorkspacePlaybookFiles(): Record<string, string> {
  const playbooksDir = path.join(DATA_DIR, 'playbooks');
  const files = fs.readdirSync(playbooksDir).filter((f) => f.endsWith('.json'));
  const result: Record<string, string> = {};
  for (const file of files) {
    result[file] = fs.readFileSync(path.join(playbooksDir, file), 'utf8');
  }
  return result;
}

const SAMPLE_SERVICE: ServiceRecord = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  code: 'clinic_website_rebuild',
  name: 'Clinic Website Rebuild',
  description: 'Custom mobile-friendly clinic website with appointment capture.',
  priceFrom: 15000,
  portfolioUrls: ['https://example.com/work/clinic'],
  active: true,
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
};

describe('Categories and Playbooks loader', () => {
  it('loads and validates all 5 workspace category definitions and playbooks cleanly', () => {
    const files = readWorkspacePlaybookFiles();
    expect(Object.keys(files).sort()).toEqual([
      'auto-workshop.json',
      'dental.json',
      'real-estate.json',
      'restaurant.json',
      'textile-manufacturing.json',
    ]);

    const bundle = loadAllPlaybooks(files, CATEGORIES_JSON, []);
    expect(bundle.categoryErrors).toEqual([]);
    expect(bundle.errors).toEqual([]);
    expect(bundle.categories).toHaveLength(5);
    expect(bundle.playbooks).toHaveLength(5);
  });

  it('rejects duplicate category codes and empty category names', () => {
    const duplicateJson = JSON.stringify([
      { code: 'dental', name: 'Dental', description: 'Clinics', active: true, osmTags: [] },
      { code: 'dental', name: 'Dental Duplicate', description: 'Dup', active: true, osmTags: [] },
    ]);
    const dupResult = parseAndValidateCategories(duplicateJson);
    expect(dupResult.categories).toEqual([]);
    expect(dupResult.errors.join(' ')).toMatch(/Duplicate category code/i);

    const emptyNameJson = JSON.stringify([
      { code: 'dental', name: '   ', description: 'Clinics', active: true, osmTags: [] },
    ]);
    const emptyResult = parseAndValidateCategories(emptyNameJson);
    expect(emptyResult.categories).toEqual([]);
    expect(emptyResult.errors.length).toBeGreaterThan(0);
  });

  it('rejects invalid JSON and missing required fields in playbooks', () => {
    const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;

    const badJson = parseAndValidatePlaybook('{ invalid json', 'dental.json', categories, []);
    expect(badJson.valid).toBe(false);
    expect(badJson.errors[0]).toMatch(/Invalid JSON/i);

    const missingFields = parseAndValidatePlaybook(
      JSON.stringify({ categoryCode: 'dental', version: 1 }),
      'dental.json',
      categories,
      [],
    );
    expect(missingFields.valid).toBe(false);
    expect(missingFields.errors.length).toBeGreaterThan(0);
  });

  it('rejects unknown category references', () => {
    const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
    const dentalRaw = fs.readFileSync(path.join(DATA_DIR, 'playbooks/dental.json'), 'utf8');
    const parsed = JSON.parse(dentalRaw) as Record<string, unknown>;
    parsed.categoryCode = 'unknown-vertical';

    const result = parseAndValidatePlaybook(
      JSON.stringify(parsed),
      'unknown.json',
      categories,
      [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(/Unknown category reference/i);
  });

  it('rejects unknown service references and accepts known service references', () => {
    const categories = parseAndValidateCategories(CATEGORIES_JSON).categories;
    const dentalRaw = fs.readFileSync(path.join(DATA_DIR, 'playbooks/dental.json'), 'utf8');
    const parsed = JSON.parse(dentalRaw) as {
      associatedServiceCodes: string[];
      rules: Array<{ serviceCode: string | null }>;
    };
    parsed.associatedServiceCodes = ['non_existent_service'];
    if (parsed.rules[0]) {
      parsed.rules[0].serviceCode = 'clinic_website_rebuild';
    }

    const rejected = parseAndValidatePlaybook(
      JSON.stringify(parsed),
      'dental.json',
      categories,
      [SAMPLE_SERVICE],
    );
    expect(rejected.valid).toBe(false);
    expect(rejected.errors.join(' ')).toMatch(/unknown associated service "non_existent_service"/i);

    parsed.associatedServiceCodes = ['clinic_website_rebuild'];
    const accepted = parseAndValidatePlaybook(
      JSON.stringify(parsed),
      'dental.json',
      categories,
      [SAMPLE_SERVICE],
    );
    expect(accepted.valid).toBe(true);
    expect(accepted.errors).toEqual([]);
  });
});
