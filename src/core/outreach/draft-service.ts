import {
  assembleEmailFromSlots,
  buildIsolatedFactCard,
  routeProspectDrafts,
  type AiCacheStore,
  type AiConclusionInput,
  type AiProviderAdapter,
  type AiProviderErrorRecord,
  type DraftOutcomeSource,
  type FactCard,
} from '../ai';
import type { ProfileSettings, ServiceRecord } from '../../shared/schemas';
import type {
  BusinessRecord,
  ContactPointRecord,
  FactRecord,
  OpportunityRecord,
} from '../../shared/types';
import { computeDraftContentHash } from './approval';
import { isContactSendable } from '../contacts/verify-rules';

export interface DraftGenerationTarget {
  business: BusinessRecord;
  websiteClassification: string;
  facts: readonly FactRecord[];
  contacts: readonly ContactPointRecord[];
  opportunity: OpportunityRecord | null;
  service: ServiceRecord | null;
  campaignId: string | null;
}

export interface PreparedDraftBundle {
  businessId: string;
  campaignId: string | null;
  opportunityId: string | null;
  contactPointId: string | null;
  toEmail: string | null;
  tone: string;
  language: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  contentHash: string;
  source: DraftOutcomeSource;
  modelUsed: string;
  status: 'DRAFT' | 'AWAITING_APPROVAL';
  claims: Array<{
    slot: string;
    claimText: string;
    factId: string;
    humanApproved: boolean;
  }>;
  conclusion: AiConclusionInput;
  factIdsCited: string[];
  warnings: string[];
}

export interface GenerateDraftsForTargetsInput {
  targets: readonly DraftGenerationTarget[];
  profile: ProfileSettings;
  provider: AiProviderAdapter | null;
  providers?: readonly AiProviderAdapter[];
  aiEnabled: boolean;
  preferredModel?: string;
  cacheStore?: AiCacheStore | null;
  nowIso: string;
  signal?: AbortSignal;
}

export function selectBestSendableContact(
  contacts: readonly ContactPointRecord[],
): ContactPointRecord | null {
  const emailContacts = contacts.filter(
    (c) =>
      c.type === 'email' &&
      !c.suppressed &&
      isContactSendable(c.verificationLevel, Boolean(c.sourceEvidenceId)),
  );
  if (emailContacts.length === 0) {
    return null;
  }
  const rank = (level: string): number => {
    switch (level) {
      case 'human_confirmed':
        return 0;
      case 'published_on_official_site':
        return 1;
      case 'mx_present':
        return 2;
      default:
        return 9;
    }
  };
  emailContacts.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) {
      return a.isPrimary ? -1 : 1;
    }
    return rank(a.verificationLevel) - rank(b.verificationLevel);
  });
  return emailContacts[0] ?? null;
}

export async function generatePreparedDraftsForTargets(
  input: GenerateDraftsForTargetsInput,
): Promise<{
  prepared: PreparedDraftBundle[];
  totalInputTokens: number;
  totalOutputTokens: number;
  cacheHits: number;
  cloudCalls: number;
  fallbackCount: number;
  providerErrors: AiProviderErrorRecord[];
}> {
  if (input.targets.length === 0) {
    return {
      prepared: [],
      totalInputTokens: 0,
      totalOutputTokens: 0,
      cacheHits: 0,
      cloudCalls: 0,
      fallbackCount: 0,
      providerErrors: [],
    };
  }

  const cards: FactCard[] = [];
  const targetByBusinessId = new Map<string, DraftGenerationTarget>();
  const cardByBusinessId = new Map<string, FactCard>();

  for (const target of input.targets) {
    targetByBusinessId.set(target.business.id, target);
    const card = buildIsolatedFactCard({
      business: target.business,
      websiteClassification: target.websiteClassification,
      facts: target.facts,
      opportunity: target.opportunity,
      service: target.service,
      tone: input.profile.writingTone,
      language: input.profile.defaultLanguage,
      nowIso: input.nowIso,
    });
    cards.push(card);
    cardByBusinessId.set(target.business.id, card);
  }

  const routed = await routeProspectDrafts({
    cards,
    styleSamples: input.profile.writingStyleSamples ?? [],
    provider: input.provider,
    providers: input.providers,
    aiEnabled: input.aiEnabled,
    preferredModel: input.preferredModel,
    cacheStore: input.cacheStore,
    signal: input.signal,
  });

  const prepared: PreparedDraftBundle[] = [];

  for (const outcome of routed.outcomes) {
    const target = targetByBusinessId.get(outcome.prospectId)!;
    const card = cardByBusinessId.get(outcome.prospectId)!;
    const selectedContact = selectBestSendableContact(target.contacts);
    const assembled = assembleEmailFromSlots({
      slots: outcome.result,
      factCard: card,
      profile: input.profile,
      service: target.service,
      recipientPersonName: selectedContact?.personName ?? null,
    });

    const toEmail = selectedContact?.value ?? null;
    const claims = assembled.claims.map((claim) => ({
      slot: claim.slot,
      claimText: claim.claimText,
      factId: claim.factId,
      humanApproved: false,
    }));

    const status = claims.length > 0 ? 'AWAITING_APPROVAL' : 'DRAFT';
    const contentHash = computeDraftContentHash(
      assembled.subject,
      assembled.bodyText,
      assembled.bodyHtml,
      toEmail,
    );

    prepared.push({
      businessId: target.business.id,
      campaignId: target.campaignId,
      opportunityId: target.opportunity?.id ?? null,
      contactPointId: selectedContact?.id ?? null,
      toEmail,
      tone: card.tone,
      language: card.language,
      subject: assembled.subject,
      bodyText: assembled.bodyText,
      bodyHtml: assembled.bodyHtml,
      contentHash,
      source: outcome.source,
      modelUsed: outcome.modelUsed,
      status,
      claims,
      conclusion: outcome.conclusion,
      factIdsCited: Array.from(new Set(claims.map((c) => c.factId))),
      warnings: [...outcome.validationErrors, ...assembled.footerWarnings],
    });
  }

  return {
    prepared,
    totalInputTokens: routed.totalInputTokens,
    totalOutputTokens: routed.totalOutputTokens,
    cacheHits: routed.cacheHits,
    cloudCalls: routed.cloudCalls,
    fallbackCount: routed.fallbackCount,
    providerErrors: routed.providerErrors,
  };
}
