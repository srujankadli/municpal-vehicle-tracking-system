import pino, { Logger, LoggerOptions } from 'pino';
import { config } from '../config';
import { redact } from './redactor';

export const SERVICE_NAME = 'waste-management-platform';

/**
 * Resolves the operational log level based on environment and configuration.
 * Production defaults strictly to 'info' to prevent verbose debug data emission.
 */
function resolveLogLevel(): string {
  if (process.env.LOG_LEVEL) {
    return process.env.LOG_LEVEL.toLowerCase();
  }
  if (config.env === 'production') {
    return 'info';
  }
  if (config.env === 'test') {
    return process.env.TEST_LOG_LEVEL || 'warn';
  }
  return 'debug';
}

/**
 * Custom serializers and hooks ensuring deep redaction across all emitted log payloads.
 */
const pinoOptions: LoggerOptions = {
  level: resolveLogLevel(),
  base: {
    service: SERVICE_NAME,
    environment: config.env,
  },
  timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
  formatters: {
    level(label) {
      return { level: label };
    },
    log(object) {
      // Pass all structured payload properties through centralized recursive redactor
      return redact(object);
    },
  },
  serializers: {
    err(err) {
      return redact(err);
    },
    error(err) {
      return redact(err);
    },
  },
};

/**
 * Factory to create structured logger instances with standard redaction formatters.
 */
export function createLoggerInstance(options?: Partial<LoggerOptions>, destination?: pino.DestinationStream): Logger {
  return pino({ ...pinoOptions, ...options }, destination);
}

/**
 * Primary structured application logger instance.
 */
export const logger: Logger = createLoggerInstance();

/**
 * Creates a child logger bound to specific request context.
 */
export function createRequestLogger(context: { requestId: string; tenantId?: string; [key: string]: any }): Logger {
  return logger.child(redact(context));
}
