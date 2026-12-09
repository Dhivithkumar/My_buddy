import type { ProfileSettings, ServiceRecord } from '../../shared/schemas';
import type { DraftGenerationResult, FactCard } from './schemas';

export interface AssembledClaimSlot {
  slot: 'opener' | 'bridge';
  claimText: string;
  factId: string;
  factKey: string;
  factValue: string;
  factStatus: 'verified' | 'observed';
  evidenceIds: string[];
  reviewBadge: '[Human Verified]' | '[Observed — Review Needed]';
}

export interface AssembledEmailDraft {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  claims: AssembledClaimSlot[];
  footerWarnings: string[];
}

export interface AssembleEmailInput {
  slots: DraftGenerationResult;
  factCard: FactCard;
  profile: ProfileSettings;
  service?: Pick<ServiceRecord, 'name' | 'description' | 'portfolioUrls'> | null;
  recipientPersonName?: string | null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanSingleParagraph(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function assembleEmailFromSlots(input: AssembleEmailInput): AssembledEmailDraft {
  const { slots, factCard, profile, service } = input;
  const footerWarnings: string[] = [];

  if (!profile.physicalAddress.trim()) {
    footerWarnings.push('Business physical address is missing in Profile Settings.');
  }
  if (!profile.yourName.trim() || !profile.businessName.trim()) {
    footerWarnings.push('Sender name or agency name is incomplete in Profile Settings.');
  }

  const factById = new Map(factCard.facts.map((fact) => [fact.fact_id, fact]));

  const assembledClaims: AssembledClaimSlot[] = [];
  const seenKeys = new Set<string>();

  for (const claim of slots.claims) {
    const matchedFact = factById.get(claim.fact_id);
    if (!matchedFact) {
      continue;
    }
    const dedupKey = `${claim.slot}:${matchedFact.fact_id}:${claim.claim_text.trim()}`;
    if (seenKeys.has(dedupKey)) {
      continue;
    }
    seenKeys.add(dedupKey);
    assembledClaims.push({
      slot: claim.slot,
      claimText: cleanSingleParagraph(claim.claim_text),
      factId: matchedFact.fact_id,
      factKey: matchedFact.key,
      factValue: matchedFact.value,
      factStatus: matchedFact.status,
      evidenceIds: matchedFact.evidence_ids,
      reviewBadge: matchedFact.review_badge,
    });
  }

  const cleanPerson = input.recipientPersonName?.trim();
  const greeting = cleanPerson ? `Hi ${cleanPerson},` : `Hi ${factCard.business_name} team,`;
  const opener = cleanSingleParagraph(slots.opener.text);
  const bridge = cleanSingleParagraph(slots.bridge.text);

  const serviceName = service?.name ?? factCard.service_name ?? 'digital setup';
  const portfolioUrl = service?.portfolioUrls?.[0] ?? null;
  const agencyName = profile.businessName.trim() || 'our studio';

  // Deterministic proof & offer slots (never fabricated by AI)
  const proofLine = portfolioUrl
    ? `At ${agencyName}, we build practical ${serviceName} improvements for local businesses (sample work: ${portfolioUrl}).`
    : `At ${agencyName}, we help local businesses with practical ${serviceName} improvements tailored to customer inquiries.`;

  const ctaLine =
    'If this would be useful right now, would you like a brief 2-minute walkthrough tailored to your setup? No pressure at all.';

  const signatureBlock = [
    profile.yourName.trim() || 'Team',
    profile.businessName.trim() || undefined,
    profile.emailSignature.trim() || undefined,
    profile.phone.trim() ? `Phone: ${profile.phone.trim()}` : undefined,
    profile.physicalAddress.trim() || undefined,
    'Reply STOP to opt out.',
  ]
    .filter((line): line is string => Boolean(line && line.length > 0))
    .join('\n');

  const bodyText = [greeting, '', opener, '', bridge, '', proofLine, '', ctaLine, '', signatureBlock].join(
    '\n',
  );

  const htmlParagraphs = [greeting, opener, bridge, proofLine, ctaLine].map(
    (p) => `<p>${escapeHtml(p)}</p>`,
  );
  const htmlFooterLines = signatureBlock
    .split('\n')
    .map((line) => escapeHtml(line))
    .join('<br/>');

  const bodyHtml = [
    '<!doctype html>',
    '<html><body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#111827;">',
    ...htmlParagraphs,
    `<p style="color:#4b5563;font-size:13px;">${htmlFooterLines}</p>`,
    '</body></html>',
  ].join('');

  return {
    subject: cleanSingleParagraph(slots.subject),
    bodyText,
    bodyHtml,
    claims: assembledClaims,
    footerWarnings,
  };
}
