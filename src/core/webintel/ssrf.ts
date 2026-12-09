export interface IpValidationResult {
  allowed: boolean;
  normalizedIp: string;
  version: 4 | 6 | 0;
  reason?: string;
}

export interface UrlSafetyResult {
  safe: boolean;
  parsedUrl?: URL;
  reason?: string;
}

const DISALLOWED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
]);

const DISALLOWED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.arpa',
  '.home.arpa',
];

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let acc = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet < 0 || octet > 255) {
      return null;
    }
    acc = (acc * 256 + octet) >>> 0;
  }
  return acc;
}

function inIpv4Cidr(ipNum: number, base: string, prefixLen: number): boolean {
  const baseNum = ipv4ToUint32(base);
  if (baseNum === null) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (baseNum & mask);
}

function checkIpv4(ip: string): IpValidationResult {
  const ipNum = ipv4ToUint32(ip);
  if (ipNum === null) {
    return { allowed: false, normalizedIp: ip, version: 0, reason: 'Invalid IPv4 syntax' };
  }

  const blockedCidrs: ReadonlyArray<readonly [string, number, string]> = [
    ['0.0.0.0', 8, 'unspecified network (0.0.0.0/8)'],
    ['10.0.0.0', 8, 'RFC1918 private network (10.0.0.0/8)'],
    ['100.64.0.0', 10, 'carrier-grade NAT (100.64.0.0/10)'],
    ['127.0.0.0', 8, 'loopback network (127.0.0.0/8)'],
    ['169.254.0.0', 16, 'link-local / cloud metadata (169.254.0.0/16)'],
    ['172.16.0.0', 12, 'RFC1918 private network (172.16.0.0/12)'],
    ['192.0.0.0', 24, 'IETF protocol assignments (192.0.0.0/24)'],
    ['192.0.2.0', 24, 'TEST-NET-1 (192.0.2.0/24)'],
    ['192.168.0.0', 16, 'RFC1918 private network (192.168.0.0/16)'],
    ['198.18.0.0', 15, 'benchmarking network (198.18.0.0/15)'],
    ['198.51.100.0', 24, 'TEST-NET-2 (198.51.100.0/24)'],
    ['203.0.113.0', 24, 'TEST-NET-3 (203.0.113.0/24)'],
    ['224.0.0.0', 4, 'multicast network (224.0.0.0/4)'],
    ['240.0.0.0', 4, 'reserved network (240.0.0.0/4)'],
  ];

  for (const [base, prefix, label] of blockedCidrs) {
    if (inIpv4Cidr(ipNum, base, prefix)) {
      return {
        allowed: false,
        normalizedIp: ip,
        version: 4,
        reason: `Blocked ${label}`,
      };
    }
  }

  return { allowed: true, normalizedIp: ip, version: 4 };
}

function expandIpv6Hextets(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0]?.trim().toLowerCase() ?? '';
  if (!withoutZone) {
    return null;
  }

  let input = withoutZone;
  // Support dotted-quad embedded IPv4 tail like ::ffff:127.0.0.1
  const lastColon = input.lastIndexOf(':');
  if (lastColon !== -1 && input.slice(lastColon + 1).includes('.')) {
    const v4Part = input.slice(lastColon + 1);
    const v4Num = ipv4ToUint32(v4Part);
    if (v4Num === null) {
      return null;
    }
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    input = `${input.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonSplit = input.split('::');
  if (doubleColonSplit.length > 2) {
    return null;
  }

  const parseSide = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) {
        return null;
      }
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (doubleColonSplit.length === 1) {
    const groups = parseSide(doubleColonSplit[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(doubleColonSplit[0]!);
  const right = parseSide(doubleColonSplit[1]!);
  if (!left || !right || left.length + right.length >= 8) {
    return null;
  }
  const missingZeros = 8 - (left.length + right.length);
  return [...left, ...new Array<number>(missingZeros).fill(0), ...right];
}

function checkIpv6(ip: string): IpValidationResult {
  const hextets = expandIpv6Hextets(ip);
  if (!hextets) {
    return { allowed: false, normalizedIp: ip, version: 0, reason: 'Invalid IPv6 syntax' };
  }

  const isAllZero = hextets.every((h) => h === 0);
  if (isAllZero) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 unspecified (::)' };
  }

  const isLoopback =
    hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1;
  if (isLoopback) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 loopback (::1)' };
  }

  // IPv4-mapped ::ffff:0:0/96
  const isV4Mapped =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff;
  if (isV4Mapped) {
    const a = (hextets[6]! >> 8) & 0xff;
    const b = hextets[6]! & 0xff;
    const c = (hextets[7]! >> 8) & 0xff;
    const d = hextets[7]! & 0xff;
    const mappedV4 = `${a}.${b}.${c}.${d}`;
    const v4Check = checkIpv4(mappedV4);
    if (!v4Check.allowed) {
      return {
        allowed: false,
        normalizedIp: ip,
        version: 6,
        reason: `Blocked IPv4-mapped IPv6 (${v4Check.reason})`,
      };
    }
    return { allowed: true, normalizedIp: ip, version: 6 };
  }

  // Unique local addresses fc00::/7
  if ((hextets[0]! & 0xfe00) === 0xfc00) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 ULA (fc00::/7)' };
  }

  // Link-local fe80::/10
  if ((hextets[0]! & 0xffc0) === 0xfe80) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 link-local (fe80::/10)' };
  }

  // Multicast ff00::/8
  if ((hextets[0]! & 0xff00) === 0xff00) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 multicast (ff00::/8)' };
  }

  // Discard prefix 100::/64
  if (
    hextets[0] === 0x0100 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0
  ) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 discard prefix (100::/64)' };
  }

  // Documentation prefix 2001:db8::/32
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) {
    return { allowed: false, normalizedIp: ip, version: 6, reason: 'Blocked IPv6 documentation prefix' };
  }

  return { allowed: true, normalizedIp: ip, version: 6 };
}

/**
 * Verifies whether an IPv4 or IPv6 address is publicly routable and safe for
 * outbound website inspection requests (blocks loopback, RFC1918, link-local,
 * cloud metadata, CGNAT, multicast, and IPv4-mapped private IPv6).
 */
export function validatePublicIpAddress(rawIp: string): IpValidationResult {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  if (!cleaned) {
    return { allowed: false, normalizedIp: '', version: 0, reason: 'Empty IP address' };
  }

  if (cleaned.includes(':')) {
    return checkIpv6(cleaned);
  }
  return checkIpv4(cleaned);
}

/**
 * Checks whether a hostname literal is an IP address and, if so, whether it is
 * safe and publicly routable. Non-IP hostnames return allowed=true here and must
 * be resolved and re-checked via DNS before connecting.
 */
export function validateTargetUrlSyntaxAndHost(rawUrl: string): UrlSafetyResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: 'Malformed URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, reason: `Disallowed scheme: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'URL credentials are not allowed' };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { safe: false, reason: `Disallowed port: ${parsed.port} (only 80/443 permitted)` };
  }

  if (
    (parsed.protocol === 'http:' && parsed.port === '443') ||
    (parsed.protocol === 'https:' && parsed.port === '80')
  ) {
    return { safe: false, reason: 'Mismatched protocol and explicit port' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return { safe: false, reason: 'Missing hostname' };
  }

  if (
    DISALLOWED_HOSTNAMES.has(host) ||
    DISALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { safe: false, reason: `Blocked internal hostname: ${host}` };
  }

  const looksLikeIp =
    /^\d+(\.\d+)*$/.test(host) ||
    host.includes(':') ||
    /^0x[0-9a-f]+$/i.test(host);

  if (looksLikeIp) {
    const ipCheck = validatePublicIpAddress(host);
    if (!ipCheck.allowed) {
      return { safe: false, reason: ipCheck.reason ?? `Blocked IP host: ${host}` };
    }
    // Reject ambiguous single-integer/hex IP literals even if they look numeric
    if (ipCheck.version === 0) {
      return { safe: false, reason: `Blocked non-standard IP host: ${host}` };
    }
  }

  return { safe: true, parsedUrl: parsed };
}
