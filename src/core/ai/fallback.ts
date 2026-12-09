import {
  DraftGenerationResultSchema,
  type DraftClaimRef,
  type DraftGenerationResult,
  type FactCard,
  type FactCardFact,
} from './schemas';

function describeFactObservation(fact: FactCardFact): string {
  const keyLabel = fact.key.replace(/[._-]+/g, ' ').trim();
  const normalizedValue = fact.value.trim();

  if (fact.key === 'website_classification') {
    if (normalizedValue === 'NO_WEBSITE_FOUND') {
      return 'we noticed your business does not currently list an official website';
    }
    if (normalizedValue === 'WEBSITE_POSSIBLY_OUTDATED') {
      return 'your website appears to have signs of an older setup';
    }
    if (normalizedValue === 'WEBSITE_INACCESSIBLE') {
      return 'your listed website did not load cleanly during a recent check';
    }
    if (normalizedValue === 'WEBSITE_FOUND_BUT_UNVERIFIED') {
      return 'your listed website could not yet be verified as official';
    }
  }

  return `we observed ${keyLabel}: ${normalizedValue}`;
}

function buildFallbackSubject(card: FactCard): string {
  const base = card.service_name ?? card.opportunity_title ?? 'Quick local check';
  const words = `${base} for ${card.business_name}`.trim().split(/\s+/).slice(0, 7);
  const subject = words.join(' ').slice(0, 80);
  return subject.length >= 3 ? subject : `Note for ${card.business_name}`;
}

/**
 * Deterministic, zero-network fallback draft generator strictly grounded in FactCard facts.
 * Used when no cloud AI key is configured, AI fails repeatedly, or a slot fails validation.
 */
export function generateDeterministicTemplateDraft(card: FactCard): DraftGenerationResult {
  const primaryFact = card.facts[0] ?? null;
  const secondaryFact = card.facts[1] ?? primaryFact;
  const claims: DraftClaimRef[] = [];

  let openerText: string;
  let openerFactId: string | null = null;
  if (primaryFact) {
    const cityNote = card.city ? ` in ${card.city}` : '';
    openerText = `While reviewing local businesses${cityNote}, ${describeFactObservation(primaryFact)} for ${card.business_name}.`;
    openerFactId = primaryFact.fact_id;
    claims.push({
      slot: 'opener',
      claim_text: openerText,
      fact_id: primaryFact.fact_id,
    });
  } else {
    const cityNote = card.city ? ` in ${card.city}` : '';
    openerText = `I am reaching out to ${card.business_name}${cityNote} regarding how local customers currently reach your team online.`;
  }

  let bridgeText: string;
  let bridgeFactId: string | null = null;
  if (card.opportunity_angle && secondaryFact) {
    bridgeText = `${card.opportunity_angle}. Based on ${secondaryFact.key.replace(/[._-]+/g, ' ')} (${secondaryFact.value}), fixing this tends to make it easier for prospective clients to contact you.`;
    bridgeFactId = secondaryFact.fact_id;
    if (secondaryFact.fact_id !== openerFactId) {
      claims.push({
        slot: 'bridge',
        claim_text: bridgeText,
        fact_id: secondaryFact.fact_id,
      });
    }
  } else if (card.opportunity_angle) {
    bridgeText = `${card.opportunity_angle}.`;
  } else {
    bridgeText =
      'Making your business details clear and easy to act on often removes friction for prospective customers.';
  }

  return DraftGenerationResultSchema.parse({
    prospect_id: card.prospect_id,
    subject: buildFallbackSubject(card),
    opener: {
      text: openerText,
      fact_id: openerFactId,
    },
    bridge: {
      text: bridgeText,
      fact_id: bridgeFactId,
    },
    claims,
  });
}
