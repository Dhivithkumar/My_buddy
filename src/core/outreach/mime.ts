const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBytesBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;

    const c0 = b0 >> 2;
    const c1 = ((b0 & 0x03) << 4) | (b1 >> 4);
    const c2 = ((b1 & 0x0f) << 2) | (b2 >> 6);
    const c3 = b2 & 0x3f;

    out += BASE64_ALPHABET[c0];
    out += BASE64_ALPHABET[c1];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[c2] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[c3] : '=';
  }
  return out;
}

export function utf8ToBase64(text: string): string {
  return encodeBytesBase64(new TextEncoder().encode(text));
}

export function utf8ToBase64Url(text: string): string {
  return utf8ToBase64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sanitizeHeaderValue(value: string): string {
  // Prevent CRLF header injection strictly
  return value.replace(/[\r\n\u0000]/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatDisplayAddress(name: string | null | undefined, email: string): string {
  const cleanEmail = sanitizeHeaderValue(email);
  const cleanName = name ? sanitizeHeaderValue(name) : '';
  if (!cleanName) {
    return cleanEmail;
  }
  const hasNonAscii = /[^\x20-\x7E]/.test(cleanName);
  const encodedName = hasNonAscii
    ? `=?UTF-8?B?${utf8ToBase64(cleanName)}?=`
    : `"${cleanName.replace(/["\\]/g, '\\$&')}"`;
  return `${encodedName} <${cleanEmail}>`;
}

function encodeSubjectHeader(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  return `=?UTF-8?B?${utf8ToBase64(clean)}?=`;
}

function normalizeCrLf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

export interface BuildRfc2822Input {
  fromEmail: string;
  fromName?: string | null;
  toEmail: string;
  toName?: string | null;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  unsubscribeEmail?: string | null;
  dateRfc2822?: string;
  boundarySeed?: string;
}

export interface BuiltRfc2822Message {
  rawMime: string;
  rawBase64Url: string;
  boundary: string;
}

/**
 * Constructs a strict RFC 2822 multipart/alternative MIME message and base64url payload
 * ready for Gmail users.messages.send (`{ raw }`). Zero Node Buffer dependency.
 */
export function buildRfc2822MimeMessage(input: BuildRfc2822Input): BuiltRfc2822Message {
  const cleanFrom = sanitizeHeaderValue(input.fromEmail);
  const cleanTo = sanitizeHeaderValue(input.toEmail);
  if (!cleanFrom.includes('@') || !cleanTo.includes('@')) {
    throw new Error('Valid From and To email addresses are required to construct MIME.');
  }

  const boundarySeed = (input.boundarySeed ?? `${Date.now()}_${cleanTo}`)
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 28);
  const boundary = `mybuddy_${boundarySeed || 'boundary'}`;
  const unsubAddress = sanitizeHeaderValue(input.unsubscribeEmail ?? cleanFrom);

  const headers = [
    `From: ${formatDisplayAddress(input.fromName, cleanFrom)}`,
    `To: ${formatDisplayAddress(input.toName, cleanTo)}`,
    `Reply-To: ${cleanFrom}`,
    `Subject: ${encodeSubjectHeader(input.subject)}`,
    `Date: ${sanitizeHeaderValue(input.dateRfc2822 ?? new Date().toUTCString())}`,
    'MIME-Version: 1.0',
    `List-Unsubscribe: <mailto:${unsubAddress}?subject=unsubscribe>`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const textPart = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    normalizeCrLf(input.bodyText),
  ].join('\r\n');

  const htmlPart = [
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    normalizeCrLf(input.bodyHtml),
  ].join('\r\n');

  const rawMime = [
    headers.join('\r\n'),
    '',
    textPart,
    '',
    htmlPart,
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n');

  return {
    rawMime,
    rawBase64Url: utf8ToBase64Url(rawMime),
    boundary,
  };
}
