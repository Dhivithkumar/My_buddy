import { validateCoordinates } from '../normalize/geo';
import type { DiscoveryRawCandidate } from './types';

export type CsvMappableField =
  | 'businessName'
  | 'category'
  | 'address'
  | 'city'
  | 'state'
  | 'country'
  | 'latitude'
  | 'longitude'
  | 'website'
  | 'phone'
  | 'email'
  | 'sourceUrl'
  | 'externalSourceId'
  | 'notes';

export type CsvColumnMapping = Partial<Record<CsvMappableField, string>>;

export interface CsvRowValidationError {
  rowNumber: number;
  message: string;
}

export interface CsvImportEvaluation {
  validCandidates: DiscoveryRawCandidate[];
  rowErrors: CsvRowValidationError[];
  totalRows: number;
}

/**
 * RFC-4180 compliant record iterator that yields logical CSV rows without
 * splitting inside quoted multiline fields.
 */
export function parseCsvMatrix(rawText: string, maxRows?: number): string[][] {
  const input = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
      if (maxRows && rows.length >= maxRows) {
        return rows;
      }
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      if (maxRows && rows.length >= maxRows) {
        return rows;
      }
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field');
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

export function previewCsv(
  rawText: string,
  previewLimit = 10,
): { headers: string[]; previewRows: Record<string, string>[]; totalEstimatedRows: number } {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length === 0) {
    throw new Error('CSV file is empty');
  }
  const headers = matrix[0]!.map((h) => h.trim());
  if (headers.some((h) => h.length === 0)) {
    throw new Error('CSV header row contains an empty column name');
  }

  const dataRows = matrix.slice(1);
  const previewRows = dataRows.slice(0, previewLimit).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      obj[header] = (cells[idx] ?? '').trim();
    });
    return obj;
  });

  return {
    headers,
    previewRows,
    totalEstimatedRows: dataRows.length,
  };
}

export function validateAndMapCsvRows(
  rawText: string,
  mapping: CsvColumnMapping,
  options: {
    fileName: string;
    defaultCategoryCode: string;
    defaultCountryCode?: string | null;
    attribution?: string;
  },
): CsvImportEvaluation {
  if (!mapping.businessName || !mapping.businessName.trim()) {
    throw new Error('Column mapping for "Business Name" is required');
  }

  const matrix = parseCsvMatrix(rawText);
  if (matrix.length < 2) {
    return { validCandidates: [], rowErrors: [], totalRows: 0 };
  }

  const headers = matrix[0]!.map((h) => h.trim());
  const headerIndex = new Map(headers.map((h, i) => [h, i]));

  const readField = (cells: string[], field: CsvMappableField): string | null => {
    const columnName = mapping[field];
    if (!columnName) {
      return null;
    }
    const idx = headerIndex.get(columnName);
    if (idx === undefined) {
      return null;
    }
    const val = (cells[idx] ?? '').trim();
    return val.length > 0 ? val : null;
  };

  const validCandidates: DiscoveryRawCandidate[] = [];
  const rowErrors: CsvRowValidationError[] = [];
  const dataRows = matrix.slice(1);

  dataRows.forEach((cells, index) => {
    const rowNumber = index + 2; // 1-based including header
    const businessName = readField(cells, 'businessName');
    if (!businessName) {
      rowErrors.push({ rowNumber, message: 'Business name is missing' });
      return;
    }

    const latStr = readField(cells, 'latitude');
    const lonStr = readField(cells, 'longitude');
    let lat: number | null = null;
    let lon: number | null = null;

    if (latStr !== null || lonStr !== null) {
      if (latStr === null || lonStr === null) {
        rowErrors.push({
          rowNumber,
          message: 'Both latitude and longitude are required when coordinates are provided',
        });
        return;
      }
      const parsedLat = Number(latStr);
      const parsedLon = Number(lonStr);
      const validCoords = validateCoordinates(parsedLat, parsedLon);
      if (!validCoords) {
        rowErrors.push({
          rowNumber,
          message: `Invalid coordinates (${latStr}, ${lonStr})`,
        });
        return;
      }
      lat = validCoords.lat;
      lon = validCoords.lon;
    }

    const category = readField(cells, 'category') ?? options.defaultCategoryCode;
    const addressStr = readField(cells, 'address');
    const city = readField(cells, 'city');
    const state = readField(cells, 'state');
    const country = readField(cells, 'country');
    const countryCode =
      country && country.length === 2
        ? country.toUpperCase()
        : (options.defaultCountryCode ?? null);

    const externalId = readField(cells, 'externalSourceId');
    const sourceUrl = readField(cells, 'sourceUrl');
    const sourceRef = externalId ?? `${options.fileName}:row:${rowNumber}`;

    const rawRecordPayload: Record<string, string | null> = {};
    headers.forEach((header, idx) => {
      rawRecordPayload[header] = (cells[idx] ?? '').trim() || null;
    });

    validCandidates.push({
      sourceCode: 'csv_import',
      sourceRef,
      recordLicence: options.attribution ? `user_provided (${options.attribution})` : 'user_provided',
      displayName: businessName,
      categoryCode: category.toLowerCase(),
      lat,
      lon,
      address: {
        ...(addressStr ? { freeform: addressStr } : {}),
        ...(city ? { locality: city } : {}),
        ...(state ? { region: state } : {}),
        ...(country ? { countryCode: countryCode ?? country } : {}),
      },
      city,
      state,
      countryCode,
      phoneRaw: readField(cells, 'phone'),
      websiteRaw: readField(cells, 'website'),
      emailRaw: readField(cells, 'email'),
      notes: readField(cells, 'notes'),
      rawPayload: {
        fileName: options.fileName,
        rowNumber,
        sourceUrl,
        attribution: options.attribution ?? null,
        row: rawRecordPayload,
      },
    });
  });

  return {
    validCandidates,
    rowErrors,
    totalRows: dataRows.length,
  };
}
