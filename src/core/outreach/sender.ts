import { evaluateSendPreconditions } from './send-guard';
import { buildRfc2822MimeMessage } from './mime';
import type { SendGuardEvaluationInput } from './types';

export interface ExecuteGuardedSendDeps {
  guardInput: SendGuardEvaluationInput;
  acquireSendLock: (draftId: string, idempotencyKey: string) => { acquired: boolean; reason?: string };
  transportSend: (rawBase64Url: string) => Promise<{ providerMessageId: string; threadId: string | null }>;
  recordSuccess: (input: {
    draftId: string;
    attemptIdempotencyKey: string;
    providerMessageId: string;
    threadId: string | null;
    rawMimeByteCount: number;
  }) => void;
  recordFailure: (input: {
    draftId: string;
    attemptIdempotencyKey: string;
    errorCode: string;
    errorMessage: string;
  }) => void;
  fromName: string | null;
  fromEmail: string;
  toName: string | null;
  idempotencyKey: string;
}

export interface ExecuteGuardedSendResult {
  sent: boolean;
  providerMessageId: string | null;
  threadId: string | null;
  blockers: string[];
  warnings: string[];
  errorMessage: string | null;
}

export async function executeGuardedSend(
  deps: ExecuteGuardedSendDeps,
): Promise<ExecuteGuardedSendResult> {
  const guard = evaluateSendPreconditions(deps.guardInput);
  if (!guard.allowed || !guard.normalizedToEmail) {
    return {
      sent: false,
      providerMessageId: null,
      threadId: null,
      blockers: guard.blockers,
      warnings: guard.warnings,
      errorMessage: guard.blockers[0] ?? 'Send blocked by safety guard.',
    };
  }

  const lock = deps.acquireSendLock(deps.guardInput.draft.id, deps.idempotencyKey);
  if (!lock.acquired) {
    const msg = lock.reason ?? 'Send already in progress or completed for this draft.';
    return {
      sent: false,
      providerMessageId: null,
      threadId: null,
      blockers: [msg],
      warnings: guard.warnings,
      errorMessage: msg,
    };
  }

  try {
    const mime = buildRfc2822MimeMessage({
      fromEmail: deps.fromEmail,
      fromName: deps.fromName,
      toEmail: guard.normalizedToEmail,
      toName: deps.toName,
      subject: deps.guardInput.draft.subject,
      bodyText: deps.guardInput.draft.bodyText,
      bodyHtml: deps.guardInput.draft.bodyHtml,
      unsubscribeEmail: deps.fromEmail,
      boundarySeed: deps.idempotencyKey,
    });

    const delivered = await deps.transportSend(mime.rawBase64Url);
    deps.recordSuccess({
      draftId: deps.guardInput.draft.id,
      attemptIdempotencyKey: deps.idempotencyKey,
      providerMessageId: delivered.providerMessageId,
      threadId: delivered.threadId,
      rawMimeByteCount: mime.rawMime.length,
    });

    return {
      sent: true,
      providerMessageId: delivered.providerMessageId,
      threadId: delivered.threadId,
      blockers: [],
      warnings: guard.warnings,
      errorMessage: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.recordFailure({
      draftId: deps.guardInput.draft.id,
      attemptIdempotencyKey: deps.idempotencyKey,
      errorCode: 'GMAIL_SEND_FAILED',
      errorMessage: message,
    });
    return {
      sent: false,
      providerMessageId: null,
      threadId: null,
      blockers: [message],
      warnings: guard.warnings,
      errorMessage: message,
    };
  }
}
