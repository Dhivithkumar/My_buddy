import type { ExportProspectRow } from './types';

export const PROSPECT_CSV_HEADERS = [
  'Business ID',
  'Business Name',
  'Category',
  'City',
  'State',
  'Country',
  'CRM Stage',
  'Lost Reason',
  'Website URL',
  'Website Classification',
  'Best Contact',
  'Contact Type',
  'Verification Level',
  'Top Opportunity',
  'Opportunity Confidence',
  'Lead Score (0-100)',
  'Score Version',
  'Score Explanation',
  'Sources & Attribution',
  'Created At (UTC)',
  'Updated At (UTC)',
] as const;

export const UTF8_BOM = '\uFEFF';

/**
 * Neutralizes spreadsheet CSV formula injection (=, +, -, @, tab, CR, LF),
 * including leading-whitespace bypasses, while keeping empty strings and plain
 * negative numbers intact.
 */
export function sanitizeSpreadsheetText(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) {
    return '';
  }
  const str = String(raw);
  if (str.length === 0) {
    return '';
  }
  // Allow plain negative numbers cleanly without prefixing an apostrophe
  if (/^-\d+(\.\d+)?$/.test(str)) {
    return str;
  }

  const firstChar = str[0];
  const trimmedFirstChar = str.trimStart()[0];
  if (
    firstChar === '\t' ||
    firstChar === '\r' ||
    firstChar === '\n' ||
    trimmedFirstChar === '=' ||
    trimmedFirstChar === '+' ||
    trimmedFirstChar === '-' ||
    trimmedFirstChar === '@'
  ) {
    return `'${str}`;
  }
  return str;
}

export function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  const safe = sanitizeSpreadsheetText(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatCsvHeaderLine(): string {
  return PROSPECT_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',') + '\r\n';
}

export function serializeProspectCsvRow(row: ExportProspectRow): string {
  const values: Array<string | number | null | undefined> = [
    row.businessId,
    row.displayName,
    row.categoryCode,
    row.city,
    row.state,
    row.countryCode,
    row.crmStage,
    row.lostReason,
    row.websiteUrl,
    row.websiteClassification,
    row.bestContactValue,
    row.bestContactType,
    row.bestContactVerification,
    row.topOpportunityTitle,
    row.topOpportunityConfidence,
    row.scoreDisplayed,
    row.scoreWeightsVersion,
    row.scoreSummaryReason,
    row.sourcesAttribution,
    row.createdAt,
    row.updatedAt,
  ];
  return values.map((v) => escapeCsvCell(v)).join(',') + '\r\n';
}

export function buildProspectCsvDocument(rows: readonly ExportProspectRow[]): string {
  return UTF8_BOM + formatCsvHeaderLine() + rows.map(serializeProspectCsvRow).join('');
}
