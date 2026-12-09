/**
 * Pure TypeScript 128-bit deterministic fingerprint (dual FNV-1a 64-bit hashes)
 * safe for both browser/renderer and Node/worker builds without node:crypto.
 */
export function computeDeterministicFingerprint(value: unknown): string {
  const canonical = JSON.stringify(sortCanonicalJson(value));
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0xaf63bd4c8601b7dfn;
  const prime = 0x100000001b3n;
  const mask64 = 0xffffffffffffffffn;

  for (let i = 0; i < canonical.length; i++) {
    const code = BigInt(canonical.charCodeAt(i));
    h1 ^= code;
    h1 = (h1 * prime) & mask64;
    h2 ^= code ^ BigInt((i + 1) & 0xff);
    h2 = (h2 * prime) & mask64;
  }

  return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`;
}

export function sortCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortCanonicalJson);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortCanonicalJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function safeParseFactValue(valueJson: string): unknown {
  try {
    return JSON.parse(valueJson);
  } catch {
    return valueJson;
  }
}
