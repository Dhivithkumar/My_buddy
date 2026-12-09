import { describe, expect, it } from 'vitest';
import { GMAIL_SEND_SCOPE } from '../../src/core/outreach';
import { sendGmailRawMessage } from '../../src/main/gmail/client';
import {
  buildGmailAuthorizationUrl,
  createPkcePair,
  evaluateOAuthCallbackRequest,
  exchangeGmailAuthCode,
  refreshGmailAccessToken,
} from '../../src/main/gmail/oauth';
import { GmailAuthError } from '../../src/main/gmail/types';

describe('Phase 5 Gmail PKCE OAuth & Send-Only Client', () => {
  it('builds least-privilege authorization URL containing strictly gmail.send scope and PKCE S256', () => {
    const raw = buildGmailAuthorizationUrl({
      clientId: '1234567890-client.apps.googleusercontent.com',
      redirectUri: 'http://127.0.0.1:54321/oauth2callback',
      state: 'state_xyz',
      codeChallenge: 'challenge_abc',
      loginHint: 'founder@agency.in',
    });

    const parsed = new URL(raw);
    expect(parsed.searchParams.get('scope')).toBe(GMAIL_SEND_SCOPE);
    expect(parsed.searchParams.get('scope')).not.toContain('gmail.readonly');
    expect(parsed.searchParams.get('scope')).not.toContain('gmail.modify');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('code_challenge')).toBe('challenge_abc');
    expect(parsed.searchParams.get('state')).toBe('state_xyz');
  });

  it('evaluates loopback OAuth callback state & exchanges PKCE code cleanly while rejecting state mismatch', async () => {
    const fetchMock: typeof fetch = async (_url, init) => {
      const bodyStr = String(init?.body ?? '');
      expect(bodyStr).toContain('grant_type=authorization_code');
      expect(bodyStr).toContain('code=auth_code_123');
      expect(bodyStr).toContain('code_verifier=');
      return new Response(
        JSON.stringify({
          access_token: 'ya29.mock_access',
          refresh_token: '1//mock_refresh',
          expires_in: 3600,
          scope: GMAIL_SEND_SCOPE,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const { codeVerifier, codeChallenge } = createPkcePair();
    const redirectUri = 'http://127.0.0.1:54321/oauth2callback';
    const expectedState = 'csrf_state_token_001';
    const authUrl = buildGmailAuthorizationUrl({
      clientId: 'desktop-client-id',
      redirectUri,
      state: expectedState,
      codeChallenge,
    });
    expect(authUrl).toContain('code_challenge_method=S256');

    const okOutcome = evaluateOAuthCallbackRequest(
      `/oauth2callback?code=auth_code_123&state=${expectedState}`,
      expectedState,
    );
    expect(okOutcome.statusCode).toBe(200);
    expect(okOutcome.code).toBe('auth_code_123');
    expect(okOutcome.error).toBeNull();

    const tokens = await exchangeGmailAuthCode({
      config: { clientId: 'desktop-client-id', clientSecret: null },
      code: okOutcome.code!,
      redirectUri,
      codeVerifier,
      fetchImpl: fetchMock,
    });

    expect(tokens.accessToken).toBe('ya29.mock_access');
    expect(tokens.refreshToken).toBe('1//mock_refresh');
    expect(tokens.scope).toBe(GMAIL_SEND_SCOPE);

    const mismatch = evaluateOAuthCallbackRequest(
      '/oauth2callback?code=auth_code_123&state=tampered_state',
      expectedState,
    );
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.code).toBeNull();
    expect(mismatch.error?.message).toMatch(/OAuth state mismatch/i);
  });

  it('refreshes access token and surfaces needsReauth=true when invalid_grant occurs', async () => {
    const okRefresh = await refreshGmailAccessToken({
      config: { clientId: 'cid', clientSecret: 'csec' },
      refreshToken: '1//old_refresh',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            access_token: 'ya29.new_access',
            expires_in: 3600,
            scope: GMAIL_SEND_SCOPE,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    expect(okRefresh.accessToken).toBe('ya29.new_access');
    expect(okRefresh.refreshToken).toBe('1//old_refresh');

    await expect(
      exchangeGmailAuthCode({
        config: { clientId: 'cid', clientSecret: null },
        code: 'bad',
        redirectUri: 'http://127.0.0.1:9999/oauth2callback',
        codeVerifier: 'v',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'Token expired or revoked' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof GmailAuthError && err.needsReauth === true);
  });

  it('sends raw base64url RFC 2822 payload to Gmail users.messages.send and handles 401 expiry', async () => {
    const sent = await sendGmailRawMessage({
      accessToken: 'ya29.valid',
      rawBase64Url: 'RnJvbTogYUBiLmluDQoNCkhlbGxv',
      fetchImpl: async (_url, init) => {
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer ya29.valid');
        expect(JSON.parse(String(init?.body)).raw).toBe('RnJvbTogYUBiLmluDQoNCkhlbGxv');
        return new Response(
          JSON.stringify({ id: 'gmail_msg_001', threadId: 'gmail_thr_001' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    expect(sent).toEqual({ providerMessageId: 'gmail_msg_001', threadId: 'gmail_thr_001' });

    await expect(
      sendGmailRawMessage({
        accessToken: 'ya29.expired',
        rawBase64Url: 'abc',
        fetchImpl: async () => new Response('', { status: 401 }),
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof GmailAuthError && err.needsReauth === true);
  });
});
