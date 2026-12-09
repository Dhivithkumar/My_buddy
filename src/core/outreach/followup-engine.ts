import { createHash } from 'node:crypto';
import type { ProfileSettings } from '../../shared/schemas';
import { canonicalizeJsonValue } from '../discovery/types';

export interface FollowUpStepDefinition {
  stepNumber: number;
  delayDays: number;
  subjectTemplate: string;
  bodyTemplate: string;
}

export interface FollowUpEligibilityInput {
  globalPauseAllSending: boolean;
  sequenceActive: boolean;
  sequenceApprovedByHuman: boolean;
  hasReplied: boolean;
  emailSuppressed: boolean;
  businessDoNotContact: boolean;
  currentStep: number;
  steps: readonly FollowUpStepDefinition[];
  lastSentAtIso: string;
  nowIso: string;
}

export interface FollowUpEligibilityResult {
  eligible: boolean;
  nextStatus?: 'stopped_reply' | 'stopped_unsubscribe' | 'stopped_dnc' | 'stopped_pause' | 'completed';
  reason: string;
  dueStep?: FollowUpStepDefinition;
}

export function buildDefaultFollowUpSteps(businessName = 'our studio'): FollowUpStepDefinition[] {
  const studio = businessName.trim() || 'our studio';
  return [
    {
      stepNumber: 1,
      delayDays: 4,
      subjectTemplate: 'Quick follow-up: {{businessName}}',
      bodyTemplate:
        'Hi {{greetingName}},\n\nJust following up briefly on my earlier note from ' +
        `${studio} regarding {{opportunityTitle}}.\n\n` +
        'If a short walkthrough would help sometime this week, feel free to reply here. Otherwise no worries at all.',
    },
    {
      stepNumber: 2,
      delayDays: 7,
      subjectTemplate: 'Closing the loop — {{businessName}}',
      bodyTemplate:
        'Hi {{greetingName}},\n\nI will leave it here so I do not crowd your inbox. ' +
        'If updating your website or online customer flow becomes a priority later, we would be happy to help.',
    },
  ];
}

export function computeFollowUpSequenceHash(steps: readonly FollowUpStepDefinition[]): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeJsonValue(steps)))
    .digest('hex');
}

/**
 * Evaluates stop-on-reply, suppression, Do-Not-Contact, pause switch, and delay window
 * for a pre-approved follow-up sequence step without fabricating any facts.
 */
export function evaluateFollowUpEligibility(
  input: FollowUpEligibilityInput,
): FollowUpEligibilityResult {
  if (input.hasReplied) {
    return {
      eligible: false,
      nextStatus: 'stopped_reply',
      reason: 'Stopped automatically because a reply was logged.',
    };
  }
  if (input.businessDoNotContact) {
    return {
      eligible: false,
      nextStatus: 'stopped_dnc',
      reason: 'Stopped automatically because prospect is marked Do Not Contact.',
    };
  }
  if (input.emailSuppressed) {
    return {
      eligible: false,
      nextStatus: 'stopped_unsubscribe',
      reason: 'Stopped automatically because recipient or domain is in suppression list.',
    };
  }
  if (input.globalPauseAllSending || !input.sequenceActive || !input.sequenceApprovedByHuman) {
    return {
      eligible: false,
      nextStatus: input.globalPauseAllSending ? 'stopped_pause' : undefined,
      reason: input.globalPauseAllSending
        ? 'Held: Global Pause All Sending switch is active.'
        : 'Follow-up sequence is inactive or awaiting human approval.',
    };
  }

  const nextStep = input.steps.find((s) => s.stepNumber === input.currentStep);
  if (!nextStep) {
    return {
      eligible: false,
      nextStatus: 'completed',
      reason: 'All pre-approved follow-up steps completed.',
    };
  }

  const lastSentMs = Date.parse(input.lastSentAtIso);
  const nowMs = Date.parse(input.nowIso);
  const requiredMs = nextStep.delayDays * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(lastSentMs) || !Number.isFinite(nowMs) || nowMs - lastSentMs < requiredMs) {
    return {
      eligible: false,
      reason: `Waiting for ${nextStep.delayDays}-day interval before follow-up step ${nextStep.stepNumber}.`,
    };
  }

  return {
    eligible: true,
    reason: `Due for pre-approved follow-up step ${nextStep.stepNumber}.`,
    dueStep: nextStep,
  };
}

export function renderPreApprovedFollowUpEmail(input: {
  step: FollowUpStepDefinition;
  businessName: string;
  recipientPersonName?: string | null;
  opportunityTitle?: string | null;
  profile: ProfileSettings;
}): { subject: string; bodyText: string } {
  const greetingName =
    input.recipientPersonName?.trim() || `${input.businessName.trim()} team`;
  const oppTitle = input.opportunityTitle?.trim() || 'your online presence';

  const replaceTokens = (tpl: string) =>
    tpl
      .replace(/\{\{businessName\}\}/g, input.businessName.trim())
      .replace(/\{\{greetingName\}\}/g, greetingName)
      .replace(/\{\{opportunityTitle\}\}/g, oppTitle);

  const footer = [
    input.profile.yourName.trim() || 'Team',
    input.profile.businessName.trim() || undefined,
    input.profile.physicalAddress.trim() || undefined,
    'Reply STOP to opt out.',
  ]
    .filter((line): line is string => Boolean(line && line.length > 0))
    .join('\n');

  return {
    subject: replaceTokens(input.step.subjectTemplate),
    bodyText: `${replaceTokens(input.step.bodyTemplate)}\n\n${footer}`,
  };
}
