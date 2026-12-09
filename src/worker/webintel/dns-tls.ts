import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { validatePublicIpAddress } from '../../core/webintel/ssrf';
import type {
  DnsObservation,
  HttpFailureCategory,
  TlsObservation,
} from '../../core/webintel/types';

export interface PublicIpResolutionResult {
  ok: boolean;
  addresses: Array<{ address: string; family: 4 | 6 }>;
  failureCategory?: HttpFailureCategory;
  errorCode?: string;
  reason?: string;
}

export interface DnsAndTlsAdapter {
  resolvePublicIps(hostname: string): Promise<PublicIpResolutionResult>;
  inspectDomainDns(hostname: string): Promise<DnsObservation>;
  inspectTls(hostname: string, pinnedIp?: string): Promise<TlsObservation>;
}

function classifyDnsErrorCode(err: unknown): {
  category: HttpFailureCategory;
  code: string;
  message: string;
} {
  const errObj = err as NodeJS.ErrnoException | undefined;
  const code = errObj?.code ?? 'DNS_ERROR';
  if (code === 'ENOTFOUND' || code === 'NXDOMAIN' || code === 'ENODATA') {
    return { category: 'dns_nxdomain', code, message: errObj?.message ?? code };
  }
  if (code === 'ETIMEOUT' || code === 'ETIMEDOUT') {
    return { category: 'dns_timeout', code, message: errObj?.message ?? code };
  }
  if (code === 'EAI_AGAIN' || code === 'ENETUNREACH' || code === 'EHOSTUNREACH') {
    return { category: 'local_network_offline', code, message: errObj?.message ?? code };
  }
  return { category: 'dns_timeout', code, message: errObj?.message ?? code };
}

/**
 * Resolves A/AAAA records via OS DNS and verifies every single returned IP against
 * our strict SSRF CIDR allowlist before any socket connection is permitted.
 */
export async function resolveAndValidatePublicIps(
  hostname: string,
): Promise<PublicIpResolutionResult> {
  const literalVersion = net.isIP(hostname);
  if (literalVersion === 4 || literalVersion === 6) {
    const check = validatePublicIpAddress(hostname);
    if (!check.allowed) {
      return {
        ok: false,
        addresses: [],
        failureCategory: 'ssrf_blocked',
        reason: check.reason,
      };
    }
    return {
      ok: true,
      addresses: [{ address: check.normalizedIp, family: literalVersion }],
    };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      return {
        ok: false,
        addresses: [],
        failureCategory: 'dns_nxdomain',
        errorCode: 'ENOTFOUND',
        reason: 'DNS returned no A/AAAA records',
      };
    }

    const validated: Array<{ address: string; family: 4 | 6 }> = [];
    for (const rec of records) {
      const check = validatePublicIpAddress(rec.address);
      if (!check.allowed) {
        return {
          ok: false,
          addresses: [],
          failureCategory: 'ssrf_blocked',
          reason: `DNS resolved ${hostname} to private/disallowed IP ${rec.address}: ${check.reason}`,
        };
      }
      validated.push({
        address: rec.address,
        family: rec.family === 6 ? 6 : 4,
      });
    }

    return { ok: true, addresses: validated };
  } catch (err) {
    const classified = classifyDnsErrorCode(err);
    return {
      ok: false,
      addresses: [],
      failureCategory: classified.category,
      errorCode: classified.code,
      reason: classified.message,
    };
  }
}

/**
 * Inspects A, AAAA, and MX records for a domain using Node DNS promises (no shell calls).
 */
export async function inspectDomainDns(hostname: string): Promise<DnsObservation> {
  let aRecords: string[] = [];
  let aaaaRecords: string[] = [];
  let mxHosts: string[] = [];
  let hasNullMx = false;
  let errorCode: string | null = null;

  try {
    aRecords = await dns.resolve4(hostname);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
      errorCode = code;
    } else if (code && code !== 'ENODATA') {
      errorCode = code;
    }
  }

  try {
    aaaaRecords = await dns.resolve6(hostname);
  } catch {
    // Missing AAAA is normal if A records exist
  }

  try {
    const mx = await dns.resolveMx(hostname);
    const sorted = [...mx].sort((a, b) => a.priority - b.priority);
    for (const record of sorted) {
      const ex = record.exchange.trim().toLowerCase();
      if (ex === '' || ex === '.') {
        hasNullMx = true;
      } else {
        mxHosts.push(ex);
      }
    }
    if (mx.length > 0 && mxHosts.length === 0) {
      hasNullMx = true;
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (!errorCode && code && code !== 'ENODATA' && code !== 'ENOTFOUND') {
      errorCode = code;
    }
  }

  const hasAddressRecords = aRecords.length > 0 || aaaaRecords.length > 0;
  if (hasAddressRecords && errorCode === 'ENOTFOUND') {
    errorCode = null;
  }

  return {
    checked: true,
    hasAddressRecords,
    aRecords,
    aaaaRecords,
    mxHosts,
    hasValidMx: mxHosts.length > 0 && !hasNullMx,
    hasNullMx,
    errorCode,
  };
}

/**
 * Inspects a remote TLS certificate directly over the validated public IP with SNI,
 * recording subject, SANs, issuer, validity window, and authorization errors.
 */
export async function inspectTlsCertificate(
  hostname: string,
  pinnedIp?: string,
  timeoutMs = 8000,
): Promise<TlsObservation> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (obs: TlsObservation) => {
      if (settled) return;
      settled = true;
      resolve(obs);
    };

    const connectHost = pinnedIp ?? hostname;
    const socket = tls.connect({
      host: connectHost,
      port: 443,
      servername: hostname,
      rejectUnauthorized: false,
      timeout: timeoutMs,
    });

    socket.once('secureConnect', () => {
      try {
        const cert = socket.getPeerCertificate(false);
        const rawSan = typeof cert.subjectaltname === 'string' ? cert.subjectaltname : '';
        const subjectAltNames = rawSan
          .split(',')
          .map((s) => s.trim().replace(/^DNS:/i, ''))
          .filter(Boolean)
          .slice(0, 25);

        const validToMs = cert.valid_to ? Date.parse(cert.valid_to) : NaN;
        const expired = Number.isFinite(validToMs) ? validToMs < Date.now() : false;
        const authErr = socket.authorizationError ? String(socket.authorizationError) : null;

        const normalizeCertField = (val: string | string[] | undefined): string | null => {
          if (Array.isArray(val)) return val[0] ?? null;
          return typeof val === 'string' ? val : null;
        };

        finish({
          checked: true,
          valid: socket.authorized && !expired,
          authorizedError: authErr ?? (expired ? 'Certificate expired' : null),
          subjectCn: normalizeCertField(cert.subject?.CN),
          subjectAltNames,
          issuer:
            normalizeCertField(cert.issuer?.O) ??
            normalizeCertField(cert.issuer?.CN),
          validFrom: cert.valid_from ?? null,
          validTo: cert.valid_to ?? null,
          expired,
        });
      } finally {
        socket.end();
        socket.destroy();
      }
    });

    socket.once('timeout', () => {
      socket.destroy();
      finish({
        checked: true,
        valid: false,
        authorizedError: 'TLS handshake timeout',
        subjectAltNames: [],
      });
    });

    socket.once('error', (err) => {
      socket.destroy();
      finish({
        checked: true,
        valid: false,
        authorizedError: err.message,
        subjectAltNames: [],
      });
    });
  });
}

export const defaultDnsAndTlsAdapter: DnsAndTlsAdapter = {
  resolvePublicIps: resolveAndValidatePublicIps,
  inspectDomainDns,
  inspectTls: inspectTlsCertificate,
};
