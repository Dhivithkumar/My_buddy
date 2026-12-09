export interface GmailOAuthTokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAtMs: number;
  scope: string;
  tokenType: string;
}

export interface GmailOAuthConfig {
  clientId: string;
  clientSecret: string | null;
}

export interface GmailSendApiResponse {
  providerMessageId: string;
  threadId: string | null;
}

export class GmailAuthError extends Error {
  constructor(
    message: string,
    readonly needsReauth: boolean,
  ) {
    super(message);
    this.name = 'GmailAuthError';
  }
}
