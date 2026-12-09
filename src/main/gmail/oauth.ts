import crypto from 'node:crypto';
import http from 'node:http';
import { shell } from 'electron';
import { GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE } from '../../core/outreach';
import { GmailAuthError, type GmailOAuthConfig, type GmailOAuthTokenSet } from './types';

export interface OAuthEndpoints {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revokeEndpoint: string;
}

export const GOOGLE_OAUTH_ENDPOINTS: OAuthEndpoints = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
};

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildGmailAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string | null;
  includeReadonlyScope?: boolean;
  authorizationEndpoint?: string;
}): string {
  const url = new URL(input.authorizationEndpoint ?? GOOGLE_OAUTH_ENDPOINTS.authorizationEndpoint);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  // Least-privilege gmail.send by default; optional read-only reply scope requested ONLY when explicitly opted in.
  const scope = input.includeReadonlyScope
    ? `${GMAIL_SEND_SCOPE} ${GMAIL_READONLY_SCOPE}`
    : GMAIL_SEND_SCOPE;
  url.searchParams.set('scope', scope);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  if (input.loginHint && input.loginHint.trim()) {
    url.searchParams.set('login_hint', input.loginHint.trim());
  }
  return url.toString();
}

interface GoogleTokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
  error_description?: unknown;
}

function parseTokenResponse(
  raw: GoogleTokenResponse,
  existingRefreshToken: string | null = null,
): GmailOAuthTokenSet {
  if (typeof raw.error === 'string') {
    const desc =
      typeof raw.error_description === 'string' ? raw.error_description : raw.error;
    const needsReauth = raw.error === 'invalid_grant' || raw.error === 'unauthorized_client';
    throw new GmailAuthError(`Google OAuth error (${raw.error}): ${desc}`, needsReauth);
  }

  if (typeof raw.access_token !== 'string' || !raw.access_token) {
    throw new GmailAuthError('Google OAuth response did not include an access_token.', true);
  }

  const scope = typeof raw.scope === 'string' ? raw.scope : GMAIL_SEND_SCOPE;
  const grantedScopes = scope.split(/\s+/).filter(Boolean);
  if (!grantedScopes.includes(GMAIL_SEND_SCOPE)) {
    throw new GmailAuthError(
      'Google OAuth consent did not grant required https://www.googleapis.com/auth/gmail.send permission.',
      true,
    );
  }

  const expiresInSec = typeof raw.expires_in === 'number' ? raw.expires_in : 3500;
  return {
    accessToken: raw.access_token,
    refreshToken:
      typeof raw.refresh_token === 'string' && raw.refresh_token
        ? raw.refresh_token
        : existingRefreshToken,
    expiresAtMs: Date.now() + expiresInSec * 1000,
    scope,
    tokenType: typeof raw.token_type === 'string' ? raw.token_type : 'Bearer',
  };
}

export async function exchangeGmailAuthCode(input: {
  config: GmailOAuthConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
  tokenEndpoint?: string;
}): Promise<GmailOAuthTokenSet> {
  const fetchFn = input.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    client_id: input.config.clientId,
    code: input.code,
    code_verifier: input.codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: input.redirectUri,
  });
  if (input.config.clientSecret) {
    params.set('client_secret', input.config.clientSecret);
  }

  const response = await fetchFn(
    input.tokenEndpoint ?? GOOGLE_OAUTH_ENDPOINTS.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    },
  );

  const json = (await response.json()) as GoogleTokenResponse;
  if (!response.ok && typeof json.error !== 'string') {
    throw new GmailAuthError(`Google OAuth token exchange failed (HTTP ${response.status})`, true);
  }
  return parseTokenResponse(json);
}

export async function refreshGmailAccessToken(input: {
  config: GmailOAuthConfig;
  refreshToken: string;
  fetchImpl?: typeof fetch;
  tokenEndpoint?: string;
}): Promise<GmailOAuthTokenSet> {
  const fetchFn = input.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    client_id: input.config.clientId,
    refresh_token: input.refreshToken,
    grant_type: 'refresh_token',
  });
  if (input.config.clientSecret) {
    params.set('client_secret', input.config.clientSecret);
  }

  const response = await fetchFn(
    input.tokenEndpoint ?? GOOGLE_OAUTH_ENDPOINTS.tokenEndpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    },
  );

  const json = (await response.json()) as GoogleTokenResponse;
  if (!response.ok && typeof json.error !== 'string') {
    throw new GmailAuthError(
      `Google OAuth refresh failed (HTTP ${response.status})`,
      response.status === 400 || response.status === 401,
    );
  }
  return parseTokenResponse(json, input.refreshToken);
}

export async function revokeGmailToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
  revokeEndpoint: string = GOOGLE_OAUTH_ENDPOINTS.revokeEndpoint,
): Promise<void> {
  const params = new URLSearchParams({ token });
  await fetchImpl(revokeEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  }).catch(() => undefined);
}

export interface LoopbackOAuthFlowOptions {
  config: GmailOAuthConfig;
  loginHint?: string | null;
  includeReadonlyScope?: boolean;
  openExternalUrl?: (url: string) => Promise<void>;
  fetchImpl?: typeof fetch;
  endpoints?: Partial<OAuthEndpoints>;
  timeoutMs?: number;
}

export interface LoopbackCallbackOutcome {
  statusCode: number;
  htmlBody: string;
  code: string | null;
  error: GmailAuthError | null;
}

/**
 * Pure request evaluator for the loopback OAuth callback (`GET /oauth2callback`).
 * Validates CSRF `state`, maps Google consent denial, and extracts authorization `code`.
 */
export function evaluateOAuthCallbackRequest(
  rawUrl: string,
  expectedState: string,
): LoopbackCallbackOutcome {
  const reqUrl = new URL(rawUrl, 'http://127.0.0.1');
  if (reqUrl.pathname !== '/oauth2callback') {
    return { statusCode: 404, htmlBody: 'Not Found', code: null, error: null };
  }

  const returnedState = reqUrl.searchParams.get('state');
  const error = reqUrl.searchParams.get('error');
  const code = reqUrl.searchParams.get('code');

  if (!returnedState || returnedState !== expectedState) {
    return {
      statusCode: 400,
      htmlBody:
        '<html><body><h2>Invalid OAuth state</h2><p>You may close this tab and retry inside My Buddy AI.</p></body></html>',
      code: null,
      error: new GmailAuthError('OAuth state mismatch; authorization rejected.', true),
    };
  }

  if (error) {
    return {
      statusCode: 400,
      htmlBody:
        '<html><body><h2>Gmail Authorization Cancelled</h2><p>You may close this window and return to My Buddy AI.</p></body></html>',
      code: null,
      error: new GmailAuthError(`Google OAuth cancelled or denied (${error}).`, true),
    };
  }

  if (!code) {
    return {
      statusCode: 400,
      htmlBody: 'Missing code',
      code: null,
      error: new GmailAuthError('Google OAuth callback did not contain an authorization code.', true),
    };
  }

  return {
    statusCode: 200,
    htmlBody:
      '<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:24px;"><h2>Gmail Connected</h2><p>My Buddy AI received send-only permission cleanly. You can close this browser tab now.</p></body></html>',
    code,
    error: null,
  };
}

/**
 * Runs an RFC 8252 loopback 127.0.0.1 PKCE OAuth authorization flow with the system browser
 * (never embedding Google login inside an Electron webview/BrowserWindow).
 */
export async function runLoopbackGmailOAuth(
  options: LoopbackOAuthFlowOptions,
): Promise<GmailOAuthTokenSet> {
  const { codeVerifier, codeChallenge } = createPkcePair();
  const expectedState = crypto.randomBytes(24).toString('base64url');
  const timeoutMs = options.timeoutMs ?? 180_000;

  let capturedCode: string | null = null;
  let capturedError: Error | null = null;
  let redirectUri = '';

  const server = http.createServer((req, res) => {
    try {
      const outcome = evaluateOAuthCallbackRequest(req.url ?? '/', expectedState);
      if (outcome.error) {
        capturedError = outcome.error;
      } else if (outcome.code) {
        capturedCode = outcome.code;
      }
      res.statusCode = outcome.statusCode;
      if (outcome.htmlBody.includes('<html')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
      }
      res.end(outcome.htmlBody);
    } catch (err) {
      capturedError = err instanceof Error ? err : new Error(String(err));
      res.statusCode = 500;
      res.end('Internal error');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind local OAuth callback port.');
  }
  redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;

  try {
    const authUrl = buildGmailAuthorizationUrl({
      clientId: options.config.clientId,
      redirectUri,
      state: expectedState,
      codeChallenge,
      loginHint: options.loginHint,
      includeReadonlyScope: options.includeReadonlyScope,
      authorizationEndpoint: options.endpoints?.authorizationEndpoint,
    });

    const openUrl = options.openExternalUrl ?? ((url: string) => shell.openExternal(url));
    await openUrl(authUrl);

    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const interval = setInterval(() => {
        if (capturedCode || capturedError) {
          clearInterval(interval);
          resolve();
          return;
        }
        if (Date.now() - startedAt > timeoutMs) {
          clearInterval(interval);
          reject(new GmailAuthError('Timed out waiting for Google browser sign-in.', true));
        }
      }, 150);
    });

    if (capturedError) {
      throw capturedError;
    }
    if (!capturedCode) {
      throw new GmailAuthError('OAuth flow finished without an authorization code.', true);
    }

    return await exchangeGmailAuthCode({
      config: options.config,
      code: capturedCode,
      redirectUri,
      codeVerifier,
      fetchImpl: options.fetchImpl,
      tokenEndpoint: options.endpoints?.tokenEndpoint,
    });
  } finally {
    server.close();
  }
}
