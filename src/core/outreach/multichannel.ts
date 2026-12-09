import type {
  BusinessRecord,
  FactRecord,
  OpportunityRecord,
} from '../../shared/types';
import type { ClaimValidationCandidate } from './types';

export interface MultichannelDraftBundle {
  channel: 'whatsapp' | 'call';
  subject: string;
  body: string;
  waMeLink: string | null;
  claims: Array<{
    claimText: string;
    factId: string;
  }>;
}

function formatFactValueSummary(key: string, valueJson: string): string {
  try {
    const val = JSON.parse(valueJson) as unknown;
    return `${key.replace(/_/g, ' ')}: ${typeof val === 'string' ? val : JSON.stringify(val)}`;
  } catch {
    return `${key}: ${valueJson}`;
  }
}

export function buildSafeWaMeLink(
  phoneE164OrRaw: string | null | undefined,
  messageText: string,
): string | null {
  if (!phoneE164OrRaw) {
    return null;
  }
  const digitsOnly = phoneE164OrRaw.replace(/[^\d]/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 16) {
    return null;
  }
  const trimmedMsg = messageText.trim();
  const base = `https://wa.me/${digitsOnly}`;
  return trimmedMsg ? `${base}?text=${encodeURIComponent(trimmedMsg)}` : base;
}

/**
 * Generates fact-grounded WhatsApp and short phone-call scripts reusing approved/verified facts
 * and active playbook opportunities — never fabricating prior calls or personal numbers.
 */
export function buildMultichannelDraftBundle(input: {
  channel: 'whatsapp' | 'call';
  business: BusinessRecord;
  facts: readonly FactRecord[];
  opportunity: OpportunityRecord | null;
  senderName: string;
  senderBusinessName: string;
  verifiedPhone: string | null;
  followUpLine?: string | null;
}): MultichannelDraftBundle {
  const usableFacts = input.facts.filter(
    (f) => f.status === 'verified' || f.status === 'observed',
  );
  if (usableFacts.length === 0) {
    throw new Error(
      'At least one stored fact with evidence is required before generating a WhatsApp or call draft.',
    );
  }

  const citedFact =
    usableFacts.find((f) => f.status === 'verified') ?? usableFacts[0]!;
  const factLine = formatFactValueSummary(citedFact.key, citedFact.valueJson);
  const openerSender = input.senderName.trim() || 'your local studio';
  const bizName = input.business.displayName;
  const angleNote = input.opportunity?.angle
    ? ` (${input.opportunity.angle.replace(/_/g, ' ')})`
    : '';

  if (input.channel === 'whatsapp') {
    const followLine = input.followUpLine?.trim()
      ? `\n${input.followUpLine.trim()}`
      : '\nHappy to share a short 1-page summary if helpful — no obligation.';
    const body = [
      `Hi ${bizName} team, I'm ${openerSender} from ${input.senderBusinessName || 'Bright Local'}.`,
      `I checked your public listing and noted: ${factLine}${angleNote}.`,
      followLine.trim(),
    ].join('\n\n');

    return {
      channel: 'whatsapp',
      subject: `WhatsApp note — ${bizName}`,
      body,
      waMeLink: buildSafeWaMeLink(input.verifiedPhone, body),
      claims: [{ claimText: factLine, factId: citedFact.id }],
    };
  }

  // Phone-call opener script + optional playbook follow-up line
  const callFollowUp = input.followUpLine?.trim()
    ? `\nFollow-up cue: "${input.followUpLine.trim()}"`
    : `\nFollow-up cue: "Would it be alright if I send over the one-page summary we put together for you?"`;

  const body = [
    `Call Opener: "Hello, is this the front desk at ${bizName}? Hi, this is ${openerSender} calling briefly regarding your public online listing."`,
    `Grounded Point: "We noticed ${factLine}${angleNote}, and wanted to check if updating that is on your radar this month."`,
    callFollowUp.trim(),
  ].join('\n\n');

  return {
    channel: 'call',
    subject: `Call script — ${bizName}`,
    body,
    waMeLink: null,
    claims: [{ claimText: factLine, factId: citedFact.id }],
  };
}

export function validateMultichannelClaims(
  claims: readonly ClaimValidationCandidate[],
  facts: readonly FactRecord[],
): { valid: boolean; reason: string | null } {
  const factIds = new Set(
    facts.filter((f) => f.status !== 'rejected' && f.status !== 'superseded').map((f) => f.id),
  );
  if (claims.length === 0) {
    return { valid: false, reason: 'At least one claim tied to an active stored fact is required.' };
  }
  for (const c of claims) {
    if (!factIds.has(c.factId)) {
      return {
        valid: false,
        reason: `Claim "${c.claimText}" references missing or rejected fact ID "${c.factId}".`,
      };
    }
  }
  return { valid: true, reason: null };
}
