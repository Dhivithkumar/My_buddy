import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import { redactAiSecrets } from '../core/ai/provider';

export const REDACTED_PATHS = [
  'apiKey',
  '*.apiKey',
  '*.*.apiKey',
  'groqApiKey',
  '*.groqApiKey',
  '*.*.groqApiKey',
  'geminiApiKey',
  '*.geminiApiKey',
  '*.*.geminiApiKey',
  'token',
  '*.token',
  '*.*.token',
  'refreshToken',
  '*.refreshToken',
  '*.*.refreshToken',
  'accessToken',
  '*.accessToken',
  '*.*.accessToken',
  'password',
  '*.password',
  '*.*.password',
  'secret',
  '*.secret',
  '*.*.secret',
  'authorization',
  '*.authorization',
  '*.*.authorization',
  'headers.authorization',
  'headers.Authorization',
  'headers.cookie',
  "headers['x-goog-api-key']",
  'xGoogApiKey',
  'clientSecret',
  '*.clientSecret',
  'oauthCode',
  'codeVerifier',
  'rawMime',
];

export interface CreateLoggerOptions {
  name?: string;
  level?: string;
}

export function createLogger(
  options: CreateLoggerOptions = {},
  destination?: DestinationStream,
): Logger {
  const pinoOptions: LoggerOptions = {
    name: options.name ?? 'my-buddy',
    level: options.level ?? process.env.MY_BUDDY_LOG_LEVEL ?? 'info',
    redact: {
      paths: REDACTED_PATHS,
      censor: '[REDACTED]',
    },
    hooks: {
      logMethod(inputArgs, method) {
        const sanitizedArgs = inputArgs.map((arg) =>
          typeof arg === 'string' ? redactAiSecrets(arg) : arg,
        ) as typeof inputArgs;
        return method.apply(this, sanitizedArgs);
      },
    },
    base: {
      pid: process.pid,
    },
  };

  return destination ? pino(pinoOptions, destination) : pino(pinoOptions);
}
