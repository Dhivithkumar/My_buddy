import ExcelJS from 'exceljs';
import {
  PROSPECT_CSV_HEADERS,
  sanitizeSpreadsheetText,
  type ExportActivityRow,
  type ExportContactRow,
  type ExportProspectRow,
  type ExportScoreComponentRow,
} from '../../core/export';

export interface XlsxWorkbookPayload {
  prospects: readonly ExportProspectRow[];
  contacts: readonly ExportContactRow[];
  scoreComponents: readonly ExportScoreComponentRow[];
  activities: readonly ExportActivityRow[];
}

function styleHeaderRow(sheet: ExcelJS.Worksheet): void {
  const header = sheet.getRow(1);
  header.font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

/**
 * Constructs a multi-sheet ExcelJS workbook cleanly readable in Microsoft Excel:
 * Sheet 1: Prospects (with CRM stage, Score, Sources & Attribution)
 * Sheet 2: Contacts (with Verification Level & Source URL)
 * Sheet 3: Score Breakdown
 * Sheet 4: Notes & Activity
 */
export async function buildProspectsXlsxBuffer(payload: XlsxWorkbookPayload): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'My Buddy AI';
  workbook.created = new Date();

  const prospectsSheet = workbook.addWorksheet('Prospects');
  prospectsSheet.columns = PROSPECT_CSV_HEADERS.map((h) => ({
    header: h,
    width: Math.max(16, h.length + 4),
  }));
  for (const row of payload.prospects) {
    prospectsSheet.addRow([
      sanitizeSpreadsheetText(row.businessId),
      sanitizeSpreadsheetText(row.displayName),
      sanitizeSpreadsheetText(row.categoryCode),
      sanitizeSpreadsheetText(row.city),
      sanitizeSpreadsheetText(row.state),
      sanitizeSpreadsheetText(row.countryCode),
      sanitizeSpreadsheetText(row.crmStage),
      sanitizeSpreadsheetText(row.lostReason),
      sanitizeSpreadsheetText(row.websiteUrl),
      sanitizeSpreadsheetText(row.websiteClassification),
      sanitizeSpreadsheetText(row.bestContactValue),
      sanitizeSpreadsheetText(row.bestContactType),
      sanitizeSpreadsheetText(row.bestContactVerification),
      sanitizeSpreadsheetText(row.topOpportunityTitle),
      sanitizeSpreadsheetText(row.topOpportunityConfidence),
      row.scoreDisplayed ?? '',
      sanitizeSpreadsheetText(row.scoreWeightsVersion),
      sanitizeSpreadsheetText(row.scoreSummaryReason),
      sanitizeSpreadsheetText(row.sourcesAttribution),
      sanitizeSpreadsheetText(row.createdAt),
      sanitizeSpreadsheetText(row.updatedAt),
    ]);
  }
  styleHeaderRow(prospectsSheet);

  const contactsSheet = workbook.addWorksheet('Contacts');
  contactsSheet.columns = [
    { header: 'Business Name', width: 28 },
    { header: 'Business ID', width: 28 },
    { header: 'Contact Type', width: 14 },
    { header: 'Value', width: 32 },
    { header: 'Verification Level', width: 26 },
    { header: 'Primary', width: 10 },
    { header: 'Suppressed', width: 12 },
    { header: 'Source Evidence ID', width: 28 },
    { header: 'Source Kind', width: 16 },
    { header: 'Source URL', width: 38 },
  ];
  for (const c of payload.contacts) {
    contactsSheet.addRow([
      sanitizeSpreadsheetText(c.businessName),
      sanitizeSpreadsheetText(c.businessId),
      sanitizeSpreadsheetText(c.contactType),
      sanitizeSpreadsheetText(c.value),
      sanitizeSpreadsheetText(c.verificationLevel),
      c.isPrimary ? 'Yes' : 'No',
      c.suppressed ? 'Yes' : 'No',
      sanitizeSpreadsheetText(c.sourceEvidenceId),
      sanitizeSpreadsheetText(c.sourceEvidenceKind),
      sanitizeSpreadsheetText(c.sourceEvidenceUrl),
    ]);
  }
  styleHeaderRow(contactsSheet);

  const scoresSheet = workbook.addWorksheet('Score Breakdown');
  scoresSheet.columns = [
    { header: 'Business Name', width: 28 },
    { header: 'Business ID', width: 28 },
    { header: 'Displayed Score', width: 16 },
    { header: 'Weights Version', width: 16 },
    { header: 'Dimension', width: 24 },
    { header: 'Normalized Value', width: 18 },
    { header: 'Weight', width: 12 },
    { header: 'Contribution', width: 14 },
    { header: 'Reason', width: 42 },
    { header: 'Supporting Ref', width: 30 },
  ];
  for (const s of payload.scoreComponents) {
    scoresSheet.addRow([
      sanitizeSpreadsheetText(s.businessName),
      sanitizeSpreadsheetText(s.businessId),
      s.totalDisplayedScore,
      sanitizeSpreadsheetText(s.weightsVersion),
      sanitizeSpreadsheetText(s.dimensionLabel),
      s.normalizedValue,
      s.weight,
      s.contribution,
      sanitizeSpreadsheetText(s.reason),
      sanitizeSpreadsheetText(s.supportingRef),
    ]);
  }
  styleHeaderRow(scoresSheet);

  const activitySheet = workbook.addWorksheet('Notes & Activity');
  activitySheet.columns = [
    { header: 'Business Name', width: 28 },
    { header: 'Business ID', width: 28 },
    { header: 'Actor', width: 12 },
    { header: 'Event Type', width: 22 },
    { header: 'Title', width: 32 },
    { header: 'Details / Note Body', width: 52 },
    { header: 'Timestamp (UTC)', width: 26 },
  ];
  for (const a of payload.activities) {
    activitySheet.addRow([
      sanitizeSpreadsheetText(a.businessName),
      sanitizeSpreadsheetText(a.businessId),
      sanitizeSpreadsheetText(a.actorType),
      sanitizeSpreadsheetText(a.type),
      sanitizeSpreadsheetText(a.title),
      sanitizeSpreadsheetText(a.body),
      sanitizeSpreadsheetText(a.createdAt),
    ]);
  }
  styleHeaderRow(activitySheet);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
