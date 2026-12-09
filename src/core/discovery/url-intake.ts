import type { DiscoveryRawCandidate } from './types';

export interface UrlIntakeEvaluation {
  validCandidates: DiscoveryRawCandidate[];
  lineErrors: Array<{ lineNumber: number; message: string }>;
  totalLines: number;
}

function deriveNameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    const base = host.split('.')[0] ?? host;
    return base
      .split(/[-_]/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  } catch {
    return rawUrl;
  }
}

/**
 * Parses a pasted list of business websites or pipe-delimited entries:
 * - `https://example.com`
 * - `Murugan Furnitures | https://muruganfurnitures.in | +91 9876543210`
 */
export function parseDirectUrlIntakeLines(
  rawText: string,
  options: {
    categoryCode: string;
    city?: string;
    state?: string;
    countryCode?: string | null;
  },
): UrlIntakeEvaluation {
  const lines = rawText
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), lineNumber: index + 1 }))
    .filter((entry) => entry.line.length > 0 && !entry.line.startsWith('#'));

  const validCandidates: DiscoveryRawCandidate[] = [];
  const lineErrors: Array<{ lineNumber: number; message: string }> = [];

  for (const { line, lineNumber } of lines) {
    const parts = line.split('|').map((p) => p.trim());
    let displayName: string | null = null;
    let urlCandidate: string | null = null;
    let phoneRaw: string | null = null;
    let emailRaw: string | null = null;

    if (parts.length === 1) {
      urlCandidate = parts[0]!;
      if (!/^https?:\/\//i.test(urlCandidate)) {
        urlCandidate = `https://${urlCandidate}`;
      }
      displayName = deriveNameFromUrl(urlCandidate);
    } else {
      displayName = parts[0] || null;
      for (const extra of parts.slice(1)) {
        if (!extra) continue;
        if (extra.includes('@') && !extra.startsWith('http')) {
          emailRaw = extra;
        } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(extra) || /^https?:\/\//i.test(extra)) {
          urlCandidate = /^https?:\/\//i.test(extra) ? extra : `https://${extra}`;
        } else if (/\d{6,}/.test(extra.replace(/[^\d]/g, ''))) {
          phoneRaw = extra;
        }
      }
    }

    if (urlCandidate) {
      try {
        const u = new URL(urlCandidate);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new Error('Only http/https URLs are supported');
        }
        urlCandidate = u.toString();
      } catch {
        lineErrors.push({
          lineNumber,
          message: `Invalid website URL on line ${lineNumber}: "${urlCandidate}"`,
        });
        continue;
      }
    }

    if (!displayName || displayName.length < 2) {
      lineErrors.push({
        lineNumber,
        message: `Missing business name on line ${lineNumber}`,
      });
      continue;
    }

    validCandidates.push({
      sourceCode: 'url_list',
      sourceRef: `url_list:${lineNumber}:${urlCandidate ?? displayName.toLowerCase()}`,
      recordLicence: 'user_provided',
      displayName,
      categoryCode: options.categoryCode.trim().toLowerCase(),
      lat: null,
      lon: null,
      address: {
        ...(options.city ? { locality: options.city } : {}),
        ...(options.state ? { region: options.state } : {}),
        ...(options.countryCode ? { countryCode: options.countryCode } : {}),
      },
      city: options.city?.trim() || null,
      state: options.state?.trim() || null,
      countryCode: options.countryCode?.trim().toUpperCase() || null,
      phoneRaw,
      websiteRaw: urlCandidate,
      emailRaw,
      notes: 'Added via direct business list intake',
      rawPayload: {
        lineNumber,
        rawLine: line,
      },
    });
  }

  return {
    validCandidates,
    lineErrors,
    totalLines: lines.length,
  };
}
