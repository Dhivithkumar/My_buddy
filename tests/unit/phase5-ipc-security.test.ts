import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/main/logger';
import {
  parseAddSuppressionInput,
  parseAiSettingsUpdateInput,
  parseConfirmSendDraftInput,
  parseGmailConfigConnectInput,
  parseGroqSettingsUpdateInput,
  parseOutreachLimitsUpdateInput,
} from '../../src/shared/ipc-validation';

describe('Phase 5 IPC Zod Validation & Log Redaction', () => {
  it('validates and rejects malformed AI, Gmail, Outreach limit, Send, and Suppression payloads', () => {
    expect(() =>
      parseAiSettingsUpdateInput({ provider: 'unknown_provider', model: 'llama3' }),
    ).toThrow();

    expect(
      parseAiSettingsUpdateInput({
        provider: 'gemini',
        model: 'gemini-2.5-flash-lite',
        apiKey: 'AIzaTest123456',
      }).provider,
    ).toBe('gemini');

    expect(
      parseAiSettingsUpdateInput({
        provider: 'groq',
        model: 'llama-3.3-70b-versatile',
      }).provider,
    ).toBe('groq');

    expect(
      parseGroqSettingsUpdateInput({
        enabled: true,
        model: 'llama-3.1-8b-instant',
        apiKey: 'gsk_test_123',
      }).enabled,
    ).toBe(true);

    expect(() =>
      parseGroqSettingsUpdateInput({ enabled: 'yes', extraKey: 1 }),
    ).toThrow(/Invalid IPC payload/);

    expect(() =>
      parseGmailConfigConnectInput({ clientId: 'short' }),
    ).toThrow();

    expect(() =>
      parseOutreachLimitsUpdateInput({
        dailySendCap: 20,
        minSendIntervalSeconds: 30,
        allowedCountries: ['IN'],
      }),
    ).toThrow();

    expect(() =>
      parseOutreachLimitsUpdateInput({
        dailySendCap: 20,
        minSendIntervalSeconds: 120,
        allowedCountries: ['INDIA'],
      }),
    ).toThrow();

    expect(() =>
      parseConfirmSendDraftInput({
        draftId: 'draft_1',
        confirmToken: 'short',
      }),
    ).toThrow();

    expect(() =>
      parseAddSuppressionInput({
        value: 'owner@clinic.in',
        entityType: 'email',
        reason: 'unknown_reason',
      }),
    ).toThrow();
  });

  it('redacts sensitive headers, tokens, OAuth verifiers, and raw MIME from Pino logs', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString('utf8'));
        callback();
      },
    });
    const logger = createLogger({ name: 'test-phase5', level: 'info' }, stream);

    logger.info(
      {
        headers: { 'x-goog-api-key': 'AIzaSuperSecretKey999' },
        accessToken: 'ya29.super-secret-token',
        refreshToken: '1//super-secret-refresh',
        clientSecret: 'GOCSPX-secret',
        codeVerifier: 'pkce-verifier-secret',
        rawMime: 'From: a@b.in...',
        safeField: 'visible',
      },
      'Redaction check',
    );

    const output = lines.join('');
    expect(output).not.toContain('AIzaSuperSecretKey999');
    expect(output).not.toContain('ya29.super-secret-token');
    expect(output).not.toContain('1//super-secret-refresh');
    expect(output).not.toContain('GOCSPX-secret');
    expect(output).not.toContain('pkce-verifier-secret');
    expect(output).not.toContain('From: a@b.in');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('visible');
  });
});
