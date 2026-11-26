import { PortfolioUrlSchema, ServiceCodeSchema } from '../../shared/schemas';

export function normalizeServiceCode(rawCode: string): string {
  return ServiceCodeSchema.parse(rawCode);
}

/**
 * Parses newline-separated portfolio URLs from form input and validates each entry.
 */
export function parsePortfolioUrlsText(rawText: string): {
  urls: string[];
  errors: string[];
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const urls: string[] = [];
  const errors: string[] = [];

  for (const line of lines) {
    const parsed = PortfolioUrlSchema.safeParse(line);
    if (!parsed.success) {
      errors.push(`Invalid URL "${line}": ${parsed.error.issues[0]?.message ?? 'invalid format'}`);
    } else {
      urls.push(parsed.data);
    }
  }

  return { urls, errors };
}
