import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { RateLimitRecord, RateLimitStore } from '../../services/rate-limit-store.interface';
import { defaultMemoryStore } from '../../services/memory-rate-limit-store';
import { resolveRateLimitStore } from '../../services/rate-limit-store.factory';
import { recordSecurityAudit } from '../../utils/audit-logger';
import { logger } from '../../utils/logger';
import { config } from '../../config';

export interface RateLimiterOptions {
  /** Time window duration in milliseconds (fixed window anchored to initial request) */
  windowMs: number;
  /** Maximum number of allowed requests within windowMs */
  maxRequests: number;
  /** Error message returned to client on HTTP 429 */
  message?: string;
  /** Machine-readable error code returned to client on HTTP 429 */
  errorCode?: string;
  /** Pluggable storage engine (defaults to defaultMemoryStore) */
  store?: RateLimitStore;
  /** Custom key generator (defaults to route + IP, incorporating verified tenant/user if present) */
  keyGenerator?: (req: Request) => string;
  /**
   * Failure mode if storage fails or throws an exception.
   * true = fail closed (HTTP 503) for security-sensitive routes (auth, payments, telemetry).
   * false = fail open (next()) for non-critical informational endpoints.
   */
  failClosed?: boolean;
}

/**
 * Default rate limiting key generator.
 * Combines route pattern and client IP securely derived by Express according to trustProxyHops.
 * For authenticated requests, incorporates server-verified tenant and user IDs to prevent
 * cross-tenant counter collisions without trusting unverified body or query parameters.
 */
export function defaultKeyGenerator(req: Request): string {
  // Use req.ip which is securely derived by Express according to trust proxy configuration
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  const route = req.baseUrl || req.path || '/';

  // Server-verified tenant and user isolation: never trust body or query params
  const tenantPart = req.tenant?.tenantId ? `:t_${req.tenant.tenantId}` : '';
  const userPart = req.user?.userId ? `:u_${req.user.userId}` : '';

  return `${route}:${ip}${tenantPart}${userPart}`;
}

/**
 * Key generator for authenticated endpoints.
 * Keyed strictly by server-verified tenant ID and user ID.
 * If unauthenticated, falls back to IP to avoid unkeyed collisions.
 */
export function authUserTenantKeyGenerator(req: Request): string {
  const route = req.baseUrl || req.path || '/';
  const tenantId = req.tenant?.tenantId;
  const userId = req.user?.userId;

  if (tenantId && userId) {
    return `${route}:t_${tenantId}:u_${userId}`;
  }

  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  return `${route}:${ip}`;
}

/**
 * Key generator for account-level authentication rate limiting.
 * Derives a non-reversible HMAC-SHA256 representation of the normalized mobile number,
 * preventing account enumeration and ensuring raw phone numbers are never stored in rate limit keys.
 */
export function authAccountKeyGenerator(req: Request): string {
  const route = req.baseUrl || req.path || '/';
  const rawMobile = req.body?.mobileNumber;

  if (!rawMobile || typeof rawMobile !== 'string') {
    const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
    return `${route}:ip_${ip}`;
  }

  const normalized = rawMobile.trim().toLowerCase();
  const hmac = crypto.createHmac('sha256', config.rateLimiting.hmacSecret).update(normalized).digest('hex');
  return `${route}:acct_${hmac}`;
}

/**
 * Key generator for authenticated telemetry devices.
 * Uses only server-verified device ID and tenant ID from TrackingService.authenticateDevice().
 * Ignores any unverified client payload fields.
 */
export function telemetryDeviceKeyGenerator(req: Request): string {
  const route = req.baseUrl || req.path || '/';
  const device = (req as any).device;

  if (device && device.id && device.tenant_id) {
    return `${route}:dev_${device.id}:t_${device.tenant_id}`;
  }

  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  return `${route}:${ip}`;
}

/**
 * Creates a rate limiting middleware with standard RFC/draft RateLimit headers.
 * Protects sensitive endpoints (login, telemetry ingest, payment order creation) from abuse.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const {
    windowMs,
    maxRequests,
    message = 'Too many requests. Please try again later.',
    errorCode = 'RATE_LIMIT_EXCEEDED',
    store,
    keyGenerator = defaultKeyGenerator,
    failClosed = true,
  } = options;

  const getStore = (): RateLimitStore => store || resolveRateLimitStore(config.rateLimiting.storeBackend);

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const activeStore = getStore();
    const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
    let key: string;
    try {
      key = keyGenerator(req);
    } catch {
      key = `${req.baseUrl || req.path}:${ip}`;
    }

    let record: RateLimitRecord;
    try {
      record = await activeStore.increment(key, windowMs);
    } catch (storeErr: any) {
      logger.error(
        {
          event: 'RATE_LIMIT_STORAGE_ERROR',
          requestId: req.id,
          method: req.method,
          path: req.path,
          errorName: storeErr?.name,
          errorMessage: storeErr?.message,
          failClosed,
        },
        `Rate limit storage failure on ${req.method} ${req.path}: ${storeErr?.message}`
      );

      if (failClosed) {
        recordSecurityAudit({
          event: 'SYSTEM_SECURITY_ERROR',
          requestId: req.id,
          ip,
          method: req.method,
          path: req.path,
          reason: `RATE_LIMIT_STORE_UNAVAILABLE: ${storeErr?.message || 'Store failure'}`,
        });

        res.status(503).json({
          error: {
            code: 'RATE_LIMIT_SERVICE_UNAVAILABLE',
            message: 'Rate limit verification is temporarily unavailable. Request blocked for security.',
          },
        });
        return;
      }

      // Safe fallback for low-risk routes explicitly configured with failClosed = false
      next();
      return;
    }

    const now = Date.now();
    const remaining = Math.max(0, maxRequests - record.count);
    const resetSeconds = Math.max(1, Math.ceil((record.resetTime - now) / 1000));

    res.setHeader('RateLimit-Limit', maxRequests.toString());
    res.setHeader('RateLimit-Remaining', remaining.toString());
    res.setHeader('RateLimit-Reset', resetSeconds.toString());

    if (record.count > maxRequests) {
      recordSecurityAudit({
        event: 'RATE_LIMIT_EXCEEDED',
        requestId: req.id,
        ip,
        method: req.method,
        path: req.path,
        reason: `${errorCode}: ${message}`,
      });
      res.setHeader('Retry-After', resetSeconds.toString());
      res.status(429).json({
        error: {
          code: errorCode,
          message,
          retryAfterSeconds: resetSeconds,
        },
      });
      return;
    }

    next();
  };
}

/**
 * Resets rate limits in the store (used during testing).
 */
export async function resetRateLimits(store?: RateLimitStore): Promise<void> {
  const activeStore = store || resolveRateLimitStore(config.rateLimiting.storeBackend);
  await activeStore.reset();
}

// Standard rate limiters configured for sensitive API routes

/** IP-based rate limiter for public authentication attempts */
export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 15,
  message: 'Too many authentication attempts. Please wait before retrying.',
  errorCode: 'AUTH_RATE_LIMIT_EXCEEDED',
  failClosed: true,
});

/** Account-level rate limiter for authentication attempts (keyed on HMAC-SHA256 of mobileNumber) */
export const authAccountRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 10,
  message: 'Too many authentication attempts for this account. Please wait before retrying.',
  errorCode: 'AUTH_ACCOUNT_RATE_LIMIT_EXCEEDED',
  keyGenerator: authAccountKeyGenerator,
  failClosed: true,
});

/** IP-based pre-authentication rate limiter for telemetry endpoint flood protection */
export const telemetryIpRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 300,
  message: 'Telemetry ingestion IP flood limit exceeded.',
  errorCode: 'TELEMETRY_IP_RATE_LIMIT_EXCEEDED',
  failClosed: true,
});

/** Device-specific rate limiter for authenticated GPS telemetry ingestion */
export const telemetryDeviceRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 120,
  message: 'Telemetry ingestion rate limit exceeded for this tracking device.',
  errorCode: 'TELEMETRY_RATE_LIMIT_EXCEEDED',
  keyGenerator: telemetryDeviceKeyGenerator,
  failClosed: true,
});

/** Legacy alias for backwards compatibility */
export const telemetryRateLimiter = telemetryIpRateLimiter;

/** Pre-authentication IP rate limiter for payment order creation */
export const paymentPreAuthIpRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 30,
  message: 'Payment order creation request limit exceeded for this IP. Please wait.',
  errorCode: 'PAYMENT_RATE_LIMIT_EXCEEDED',
  failClosed: true,
});

/** Authenticated per-user and per-tenant rate limiter for payment order creation */
export const paymentUserRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 30,
  message: 'Payment order creation rate limit exceeded for your account. Please wait.',
  errorCode: 'PAYMENT_USER_RATE_LIMIT_EXCEEDED',
  keyGenerator: authUserTenantKeyGenerator,
  failClosed: true,
});

/** Legacy alias for backwards compatibility */
export const paymentRateLimiter = paymentPreAuthIpRateLimiter;

/** Rate limiter for inbound payment gateway webhook deliveries */
export const webhookRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: 120,
  message: 'Payment webhook delivery rate limit exceeded.',
  errorCode: 'WEBHOOK_RATE_LIMIT_EXCEEDED',
  failClosed: true,
});
