import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/main/logger';

describe('createLogger secret redaction', () => {
  it('redacts apiKey, refreshToken, accessToken, secret, password, and authorization headers', () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const logger = createLogger({ name: 'test-logger', level: 'info' }, sink);
    logger.info(
      {
        apiKey: 'sk-live-super-secret-key',
        nested: {
          refreshToken: 'refresh-secret-token',
          accessToken: 'access-secret-token',
          password: 'my-password-123',
          secret: 'top-secret-value',
        },
        headers: {
          authorization: 'Bearer secret-jwt',
          cookie: 'session=abc123',
        },
        safeField: 'visible-value',
      },
      'Auth check',
    );

    const output = chunks.join('');
    expect(output).not.toContain('sk-live-super-secret-key');
    expect(output).not.toContain('refresh-secret-token');
    expect(output).not.toContain('access-secret-token');
    expect(output).not.toContain('my-password-123');
    expect(output).not.toContain('top-secret-value');
    expect(output).not.toContain('Bearer secret-jwt');
    expect(output).not.toContain('session=abc123');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('visible-value');
  });
});
