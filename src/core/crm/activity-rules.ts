import type { CrmActivityType, SharedCrmStage } from './types';

export interface ActivityPayloadDescriptor {
  actorType: 'user' | 'system';
  type: CrmActivityType;
  title: string;
  body: string | null;
  metadata: Record<string, unknown>;
  dedupeKey: string | null;
}

export function buildUserNoteActivity(body: string): ActivityPayloadDescriptor {
  const clean = body.trim();
  if (!clean) {
    throw new Error('Note text cannot be empty.');
  }
  return {
    actorType: 'user',
    type: 'note',
    title: 'Note added',
    body: clean,
    metadata: {},
    dedupeKey: null,
  };
}

export function buildStageChangeActivity(input: {
  historyId: string;
  fromStage: SharedCrmStage;
  toStage: SharedCrmStage;
  source: string;
  reason?: string | null;
  isReopen?: boolean;
}): ActivityPayloadDescriptor {
  const isLost = input.toStage === 'Lost';
  const type: CrmActivityType = isLost
    ? 'marked_lost'
    : input.isReopen
      ? 'reopened'
      : 'stage_change';

  const title = isLost
    ? `Marked Lost (was ${input.fromStage})`
    : input.isReopen
      ? `Reopened prospect to ${input.toStage}`
      : `Stage changed: ${input.fromStage} → ${input.toStage}`;

  return {
    actorType: input.source === 'user_manual' || input.source === 'system_reopen' ? 'user' : 'system',
    type,
    title,
    body: input.reason?.trim() || null,
    metadata: {
      fromStage: input.fromStage,
      toStage: input.toStage,
      source: input.source,
    },
    dedupeKey: `stage_history:${input.historyId}`,
  };
}

export function buildPhase5EventActivity(
  input:
    | { kind: 'draft_generated'; draftId: string; subject: string; modelUsed: string }
    | { kind: 'draft_approved'; draftId: string; approvedAt: string; subject: string }
    | { kind: 'email_sent'; messageId: string; draftId: string; toAddress: string; gmailMessageId: string | null },
): ActivityPayloadDescriptor {
  if (input.kind === 'draft_generated') {
    return {
      actorType: 'system',
      type: 'draft_generated',
      title: 'Outreach draft generated',
      body: `Subject: ${input.subject} (${input.modelUsed})`,
      metadata: { draftId: input.draftId, modelUsed: input.modelUsed },
      dedupeKey: `draft_generated:${input.draftId}`,
    };
  }
  if (input.kind === 'draft_approved') {
    return {
      actorType: 'user',
      type: 'draft_approved',
      title: 'Outreach draft approved',
      body: `Approved subject: ${input.subject}`,
      metadata: { draftId: input.draftId, approvedAt: input.approvedAt },
      dedupeKey: `draft_approved:${input.draftId}:${input.approvedAt}`,
    };
  }
  return {
    actorType: 'system',
    type: 'email_sent',
    title: `Email sent to ${input.toAddress}`,
    body: input.gmailMessageId ? `Gmail Message ID: ${input.gmailMessageId}` : null,
    metadata: {
      messageId: input.messageId,
      draftId: input.draftId,
      toAddress: input.toAddress,
      gmailMessageId: input.gmailMessageId,
    },
    dedupeKey: `email_sent:${input.messageId}`,
  };
}
