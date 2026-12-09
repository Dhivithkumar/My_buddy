const SINGLE_STOP_TOKENS = new Set([
  'pvt',
  'ltd',
  'llp',
  'and',
  'the',
  'shop',
  'store',
  'inc',
  'llc',
  'corp',
  'limited',
  'company',
  'services',
  'service',
  'solutions',
  'solution',
  'group',
  'enterprises',
  'enterprise',
  'international',
  'global',
  'clinic',
  'agency',
  'studio',
  'industries',
  'associates',
  'partners',
  'consulting',
  'consultancy',
  'technologies',
  'tech',
  'systems',
  'holdings',
  'traders',
  'trading',
]);

const TRANSLITERATION_MAP: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ł: 'l',
};

/**
 * Normalizes a business name deterministically for deduplication without
 * modifying the preserved original display name.
 */
export function normalizeBusinessName(rawName: string): string {
  if (!rawName) {
    return '';
  }

  let value = rawName.normalize('NFKC').toLowerCase();

  // Strip Latin combining accents after NFD decomposition, then restore NFC so
  // non-Latin combining marks (e.g. Tamil/Devanagari vowel signs & viramas) survive
  value = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');

  // Fold common ligatures/special Latin letters
  value = value.replace(/[ßæœøđðþł]/g, (ch) => TRANSLITERATION_MAP[ch] ?? ch);

  // Drop multi-word phrase "private limited" before token stripping
  value = value.replace(/\bprivate\s+limited\b/g, ' ');

  // Replace '&' and punctuation with spaces while preserving non-Latin combining marks
  value = value.replace(/&/g, ' ');
  value = value.replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ');

  const rawTokens = value
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const filteredTokens = rawTokens.filter((token) => !SINGLE_STOP_TOKENS.has(token));
  const tokens = filteredTokens.length > 0 ? filteredTokens : rawTokens;

  return tokens.join(' ').trim();
}
