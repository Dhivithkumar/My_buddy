import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export const REDACTED_PATHS = [
  'apiKey',
  '*.apiKey',
  '*.*.apiKey',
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
  'headers.cookie',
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
    base: {
      pid: process.pid,
    },
  };

  return destination ? pino(pinoOptions, destination) : pino(pinoOptions);
}
