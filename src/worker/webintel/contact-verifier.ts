import type { ExtractedContactCandidate } from '../../core/contacts/extract';
import { resolveEmailVerificationLevel } from '../../core/contacts/verify-rules';
import { COLLECTOR_VERSION, type DnsObservation } from '../../core/webintel/types';
import type { ContactPointRepository } from '../../db/repo/contact-repo';
import type { EvidenceRepository } from '../../db/repo/evidence-repo';
import type { ContactPointRecord } from '../../shared/types';
import type { DnsAndTlsAdapter } from './dns-tls';

export async function verifyAndPersistContacts(input: {
  businessId: string;
  candidates: readonly ExtractedContactCandidate[];
  siteEvidenceId: string | null;
  rawEvidenceId: string | null;
  dnsAdapter: DnsAndTlsAdapter;
  contactRepo: ContactPointRepository;
  evidenceRepo: EvidenceRepository;
  observedAt: string;
}): Promise<ContactPointRecord[]> {
  const emailDnsCache = new Map<string, DnsObservation>();
  const saved: ContactPointRecord[] = [];

  for (const candidate of input.candidates) {
    const sourceEvidenceId = candidate.fromOfficialWebsite
      ? input.siteEvidenceId
      : input.rawEvidenceId;

    if (candidate.type === 'email') {
      const domain = candidate.emailDomain;
      let dnsObs: DnsObservation | null = null;
      if (domain) {
        const cached = emailDnsCache.get(domain);
        if (cached) {
          dnsObs = cached;
        } else {
          dnsObs = await input.dnsAdapter.inspectDomainDns(domain);
          emailDnsCache.set(domain, dnsObs);
          input.evidenceRepo.append({
            businessId: input.businessId,
            kind: 'dns_mx',
            url: `https://${domain}`,
            observedAt: input.observedAt,
            value: {
              domain,
              purpose: 'email_mx_verification',
              ...dnsObs,
            },
            collectorVersion: COLLECTOR_VERSION,
          });
        }
      }

      const existing = input.contactRepo.getByUniqueKey(
        input.businessId,
        'email',
        candidate.valueNorm,
      );
      const level = resolveEmailVerificationLevel({
        dns: dnsObs,
        publishedOnOfficialSite: candidate.fromOfficialWebsite,
        hasOfficialEvidenceId: Boolean(input.siteEvidenceId),
        existingLevel: existing?.verificationLevel ?? null,
      });

      const persisted = input.contactRepo.upsertContact({
        businessId: input.businessId,
        type: 'email',
        value: candidate.value,
        valueNorm: candidate.valueNorm,
        sourceEvidenceId,
        verificationLevel: level,
        personName: candidate.personName ?? null,
        roleDesignation: candidate.roleDesignation ?? null,
        sourceUrl: candidate.sourceUrl ?? null,
        collectedAt: input.observedAt,
        lastCheckedAt: input.observedAt,
      });
      saved.push(persisted);
      continue;
    }

    const existing = input.contactRepo.getByUniqueKey(
      input.businessId,
      candidate.type,
      candidate.valueNorm,
    );
    const level =
      existing?.verificationLevel === 'human_confirmed'
        ? 'human_confirmed'
        : existing?.verificationLevel === 'invalid'
          ? 'invalid'
          : candidate.fromOfficialWebsite && input.siteEvidenceId
            ? 'published_on_official_site'
            : 'syntax_valid';

    const persisted = input.contactRepo.upsertContact({
      businessId: input.businessId,
      type: candidate.type,
      value: candidate.value,
      valueNorm: candidate.valueNorm,
      sourceEvidenceId,
      verificationLevel: level,
      personName: candidate.personName ?? null,
      roleDesignation: candidate.roleDesignation ?? null,
      sourceUrl: candidate.sourceUrl ?? null,
      collectedAt: input.observedAt,
      lastCheckedAt: input.observedAt,
    });
    saved.push(persisted);
  }

  return saved;
}
