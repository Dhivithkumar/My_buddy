import { GmailAuthError, type GmailSendApiResponse } from './types';

export const GMAIL_MESSAGES_SEND_ENDPOINT =
  'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

interface RawGmailSendPayload {
  id?: unknown;
  threadId?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

export async function sendGmailRawMessage(input: {
  accessToken: string;
  rawBase64Url: string;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  timeoutMs?: number;
}): Promise<GmailSendApiResponse> {
  const fetchFn = input.fetchImpl ?? fetch;
  const endpoint = input.endpoint ?? GMAIL_MESSAGES_SEND_ENDPOINT;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error('Gmail send request timed out')),
    input.timeoutMs ?? 20_000,
  );

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: input.rawBase64Url }),
      signal: controller.signal,
    });

    if (response.status === 401) {
      throw new GmailAuthError('Gmail access token expired or was revoked.', true);
    }

    const payload = (await response.json().catch(() => ({}))) as RawGmailSendPayload;

    if (!response.ok) {
      const apiMsg =
        typeof payload.error?.message === 'string'
          ? payload.error.message
          : `HTTP ${response.status}`;
      const needsReauth = response.status === 403 && /insufficient|scope|auth/i.test(apiMsg);
      throw new GmailAuthError(`Gmail send failed: ${apiMsg}`, needsReauth);
    }

    if (typeof payload.id !== 'string' || !payload.id) {
      throw new Error('Gmail send response did not return a message ID.');
    }

    return {
      providerMessageId: payload.id,
      threadId: typeof payload.threadId === 'string' ? payload.threadId : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
