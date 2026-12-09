import type { ManualReplyOutcome } from '../../shared/types';

export const MANUAL_REPLY_OUTCOMES: readonly ManualReplyOutcome[] = [
  'interested',
  'not_interested',
  'meeting_requested',
  'asked_more_info',
  'not_now',
  'unsubscribe',
  'other',
] as const;

export const REPLY_OUTCOME_LABELS: Record<ManualReplyOutcome, string> = {
  interested: 'Interested',
  not_interested: 'Not interested',
  meeting_requested: 'Meeting requested',
  asked_more_info: 'Asked for more information',
  not_now: 'Not now',
  unsubscribe: 'Unsubscribe / Opt-out',
  other: 'Other',
};

export function isPositiveReplyOutcome(outcome: ManualReplyOutcome): boolean {
  return (
    outcome === 'interested' ||
    outcome === 'meeting_requested' ||
    outcome === 'asked_more_info'
  );
}

export function validateManualReplyDate(replyDateIso: string, sentAtIso: string): void {
  const replyMs = Date.parse(replyDateIso);
  const sentMs = Date.parse(sentAtIso);
  if (!Number.isFinite(replyMs)) {
    throw new Error('Reply date must be a valid timestamp.');
  }
  if (Number.isFinite(sentMs) && replyMs < sentMs - 24 * 60 * 60 * 1000) {
    throw new Error('Reply date cannot be earlier than the original sent email date.');
  }
}

export function formatReplyActivityBody(input: {
  outcome: ManualReplyOutcome;
  replyDate: string;
  toAddress: string;
  notes: string | null;
  correctionReason?: string;
}): string {
  const parts = [
    `Outcome: ${REPLY_OUTCOME_LABELS[input.outcome]}`,
    `In response to sent email (${input.toAddress}) on ${input.replyDate.slice(0, 10)}`,
  ];
  if (input.notes?.trim()) {
    parts.push(`Notes: ${input.notes.trim()}`);
  }
  if (input.correctionReason?.trim()) {
    parts.push(`Correction note: ${input.correctionReason.trim()}`);
  }
  return parts.join(' · ');
}
