import type { EligibleFactLookupItem } from './types';

export interface DetectedUnboundClaim {
  sentence: string;
  reason: string;
}

const RISKY_ASSERTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(your|the)\s+(website|site|domain|ssl|certificate|booking|menu|reviews?)\b/i,
    reason: 'Mentions a business web attribute',
  },
  {
    pattern: /\b\d{1,3}%\b/i,
    reason: 'Contains a percentage statistic',
  },
  {
    pattern: /\b(no website|broken link|outdated|down|missing\s+ssl|copyright\s+\d{4})\b/i,
    reason: 'Makes a specific technical defect assertion',
  },
  {
    pattern: /\b(losing\s+(?:customers|clients|leads)|(?:website|site)\s+is\s+broken)\b/i,
    reason: 'Makes a speculative loss or broken-site assertion',
  },
  {
    pattern:
      /(?:(?:\$|₹|£|€|rs\.?\s*)\s*\d[\d,]*(?:\.\d+)?(?:\s*[km])?|\b\d[\d,]*(?:\.\d+)?\s*[km]?\b)[^.\n]{0,40}\b(?:revenue|sales|profit|income)\b/i,
    reason: 'Contains a quantitative revenue or financial projection claim',
  },
];

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 12);
}

function isDeterministicBoilerplate(sentence: string): boolean {
  const lower = sentence.toLowerCase();
  if (lower.startsWith('hi ') && lower.endsWith('team,')) {
    return true;
  }
  if (lower.startsWith('at ') && lower.includes('local businesses')) {
    return true;
  }
  if (lower.includes('2-minute walkthrough') || lower.includes('reply stop to opt out')) {
    return true;
  }
  return false;
}

/**
 * Scans edited email prose for factual assertions that do not match any approved claim text
 * or bound fact snippet, preventing users or AI from slipping unverified claims into sends.
 */
export function findUnboundFactualSentences(
  bodyText: string,
  boundClaimTexts: readonly string[],
  knownFacts: readonly EligibleFactLookupItem[],
): DetectedUnboundClaim[] {
  const normalizedBound = boundClaimTexts.map((t) => t.toLowerCase().trim()).filter(Boolean);
  const hasAnyFacts = knownFacts.some(
    (f) => f.status === 'verified' || f.status === 'observed',
  );

  const findings: DetectedUnboundClaim[] = [];
  for (const sentence of splitSentences(bodyText)) {
    if (isDeterministicBoilerplate(sentence)) {
      continue;
    }

    const lower = sentence.toLowerCase();
    const matchedBound = normalizedBound.some(
      (bound) => lower.includes(bound) || bound.includes(lower),
    );
    if (matchedBound) {
      continue;
    }

    for (const rule of RISKY_ASSERTION_PATTERNS) {
      if (rule.pattern.test(sentence)) {
        findings.push({
          sentence,
          reason: hasAnyFacts
            ? `${rule.reason}; link it to a verified/observed fact or remove the claim before sending.`
            : `${rule.reason}, but this business has no verified or observed facts attached.`,
        });
        break;
      }
    }
  }

  return findings;
}
