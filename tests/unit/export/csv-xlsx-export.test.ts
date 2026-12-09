import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  buildProspectCsvDocument,
  PROSPECT_CSV_HEADERS,
  UTF8_BOM,
  type ExportProspectRow,
} from '../../../src/core/export';
import { buildProspectsXlsxBuffer } from '../../../src/main/export/xlsx';

describe('Phase 6 CSV & XLSX Export Formatting, Attribution & Injection Safety', () => {
  const sampleRow: ExportProspectRow = {
    businessId: 'biz_01',
    displayName: 'Smile, "Care" Studio\nClinic',
    categoryCode: 'dental',
    city: 'Tiruppur',
    state: 'Tamil Nadu',
    countryCode: 'IN',
    crmStage: 'Sent',
    lostReason: null,
    websiteUrl: 'https://smilecare.in',
    websiteClassification: 'CONFIRMED_OFFICIAL_WEBSITE',
    bestContactValue: 'hello@smilecare.in',
    bestContactType: 'email',
    bestContactVerification: 'published_on_official_site',
    topOpportunityTitle: 'Add direct appointment booking',
    topOpportunityConfidence: 'high',
    scoreDisplayed: 84,
    scoreWeightsVersion: 'v1',
    scoreSummaryReason: 'Strong fit + confirmed website + verified email',
    sourcesAttribution: 'osm_overpass:node/1001 (ODbL-1.0)',
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };

  const formulaRow: ExportProspectRow = {
    ...sampleRow,
    businessId: 'biz_02',
    displayName: '=cmd|"/c calc"!A0',
    crmStage: 'Discovered',
    sourcesAttribution: 'csv_import:manual_upload (User-provided)',
    lostReason: '',
  };

  it('produces UTF-8 BOM CSV escaping commas, quotes, newlines, empty values, and formulas', () => {
    const csv = buildProspectCsvDocument([sampleRow, formulaRow]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toContain(PROSPECT_CSV_HEADERS.join(','));
    expect(csv).toContain('"Smile, ""Care"" Studio\nClinic"');
    expect(csv).toContain("'=cmd|");
    expect(csv).toContain('osm_overpass:node/1001 (ODbL-1.0)');
  });

  it('builds a valid 4-sheet ExcelJS XLSX workbook preserving sources and contact verification', async () => {
    const buffer = await buildProspectsXlsxBuffer({
      prospects: [sampleRow],
      contacts: [
        {
          businessId: 'biz_01',
          businessName: sampleRow.displayName,
          contactType: 'email',
          value: 'hello@smilecare.in',
          verificationLevel: 'published_on_official_site',
          isPrimary: true,
          suppressed: false,
          sourceEvidenceId: 'ev_1',
          sourceEvidenceKind: 'http_check',
          sourceEvidenceUrl: 'https://smilecare.in/contact',
        },
      ],
      scoreComponents: [
        {
          businessId: 'biz_01',
          businessName: sampleRow.displayName,
          totalDisplayedScore: 84,
          weightsVersion: 'v1',
          dimensionKey: 'service_fit',
          dimensionLabel: 'Service Fit',
          normalizedValue: 0.9,
          weight: 0.25,
          contribution: 22.5,
          reason: 'Direct playbook match',
          supportingRef: 'fact_1',
        },
      ],
      activities: [
        {
          businessId: 'biz_01',
          businessName: sampleRow.displayName,
          actorType: 'user',
          type: 'note',
          title: 'Note added',
          body: 'Called reception, spoke to Dr. Karthik.',
          createdAt: '2026-11-27T01:00:00.000Z',
        },
      ],
    });

    const parsed = new ExcelJS.Workbook();
    await parsed.xlsx.load(buffer as unknown as ArrayBuffer);

    expect(parsed.worksheets.map((w) => w.name)).toEqual([
      'Prospects',
      'Contacts',
      'Score Breakdown',
      'Notes & Activity',
    ]);

    const pSheet = parsed.getWorksheet('Prospects')!;
    expect(pSheet.getRow(1).getCell(19).value).toBe('Sources & Attribution');
    expect(pSheet.getRow(2).getCell(19).value).toBe('osm_overpass:node/1001 (ODbL-1.0)');

    const cSheet = parsed.getWorksheet('Contacts')!;
    expect(cSheet.getRow(2).getCell(5).value).toBe('published_on_official_site');
    expect(cSheet.getRow(2).getCell(10).value).toBe('https://smilecare.in/contact');
  });
});
