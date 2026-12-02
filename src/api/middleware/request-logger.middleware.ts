import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { logger, createRequestLogger } from '../../utils/logger';

declare global {
  namespace Express {
    interface Request {
      id?: string;
      log?: ReturnType<typeof createRequestLogger>;
    }
  }
}

// Validation pattern for client-provided X-Request-Id header: 8-64 alphanumeric, dash, or underscore
const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9_\-]{8,64}$/;

/**
 * Validates an incoming client request ID or generates a secure UUID v4.
 * Never blindly trusts arbitrary client-supplied strings.
 */
export function resolveRequestId(rawHeader: string | undefined): string {
  if (rawHeader && typeof rawHeader === 'string') {
    const trimmed = rawHeader.trim();
    if (SAFE_REQUEST_ID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

/**
 * Request correlation and structured completion logging middleware.
 * Injects X-Request-Id, tracks execution duration, and emits single-line JSON records.
 * Strictly avoids logging request bodies, query strings, and authentication headers.
 */
export function requestCorrelationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = resolveRequestId(req.headers['x-request-id'] as string | undefined);
  req.id = requestId;
  req.log = createRequestLogger({ requestId });

  // Propagate request ID back to client
  res.setHeader('X-Request-Id', requestId);

  const startTime = process.hrtime.bigint();

  // Log completion on response finish (failsafe: never crash request or leak errors)
  res.on('finish', () => {
    try {
      const durationNs = process.hrtime.bigint() - startTime;
      const durationMs = Number(durationNs) / 1_000_000;
      const roundedDurationMs = Math.round(durationMs * 100) / 100;

      const logData = {
        event: 'HTTP_REQUEST_COMPLETED',
        requestId,
        method: req.method,
        path: req.path, // Sanitized path without query parameters
        statusCode: res.statusCode,
        durationMs: roundedDurationMs,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
      };

      if (res.statusCode >= 500) {
        logger.error(logData, `HTTP ${req.method} ${req.path} completed with server error ${res.statusCode}`);
      } else if (res.statusCode >= 400) {
        logger.warn(logData, `HTTP ${req.method} ${req.path} completed with client error ${res.statusCode}`);
      } else {
        logger.info(logData, `HTTP ${req.method} ${req.path} completed successfully with ${res.statusCode}`);
      }
    } catch {
      // Safe fallback: logger failures must not affect application operation
    }
  });

  next();
}
