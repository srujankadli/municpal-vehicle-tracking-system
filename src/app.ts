import express, { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { errorHandler } from './api/middleware/error.middleware';
import authRoutes from './api/v1/auth.routes';
import discoveryRoutes from './api/v1/discovery.routes';
import tenantRoutes from './api/v1/tenant.routes';
import propertyRoutes from './api/v1/property.routes';
import accountingRoutes from './api/v1/accounting.routes';
import telemetryRoutes from './api/v1/telemetry.routes';
import citizenTrackingRoutes from './api/v1/citizen-tracking.routes';
import authorityTrackingRoutes from './api/v1/authority-tracking.routes';
import paymentRoutes from './api/v1/payment.routes';
import webhookRoutes from './api/v1/webhook.routes';
import billingRoutes from './api/v1/billing.routes';
import driverRoutes from './api/v1/driver-portal.routes';
import complaintRoutes from './api/v1/complaint.routes';
import { scheduleRoutes } from './api/v1/schedule.routes';
import { stopLoggingRoutes } from './api/v1/stop-logging.routes';
import { driverWorkforceRoutes } from './api/v1/driver-workforce.routes';
import referenceRoutes from './api/v1/reference.routes';
import complianceEvidenceRoutes from './api/v1/compliance-evidence.routes';
import complianceWorkflowRoutes from './api/v1/compliance-workflow.routes';
import { config } from './config';
import { runtimePool } from './db/pool';
import { requestCorrelationMiddleware } from './api/middleware/request-logger.middleware';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  // Request correlation, tracing, and structured logging middleware
  app.use(requestCorrelationMiddleware);

  // Configurable Reverse Proxy Hop Trust
  if (config.trustProxyHops > 0) {
    app.set('trust proxy', config.trustProxyHops);
  } else {
    app.set('trust proxy', false);
  }

  // Hardened Security Headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api') || req.path === '/health' || req.path === '/ready') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none';");
    } else {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.tile.openstreetmap.org https://server.arcgisonline.com; connect-src 'self'; frame-ancestors 'none';"
      );
    }
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    next();
  });

  // Strict Origin-Allowlist CORS Policy
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = config.cors.allowedOrigins;

    if (origin && typeof origin === 'string') {
      if (allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Tenant-Id, X-Device-Token, X-Idempotency-Key, X-Webhook-Signature, X-Request-Id'
        );
        res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
        res.setHeader('Access-Control-Max-Age', '86400');
      }
    }

    if (req.method === 'OPTIONS') {
      if (origin && typeof origin === 'string' && !allowedOrigins.includes(origin)) {
        res.status(403).json({
          error: {
            code: 'CORS_ORIGIN_NOT_ALLOWED',
            message: 'Cross-origin request from this origin is not permitted.',
          },
        });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Middleware with raw body retention for webhook signature verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  // Liveness check endpoint (process responsiveness & policy flags)
  app.get('/health', (req: Request, res: Response) => {
    res.json({
      status: 'UP',
      timestamp: new Date().toISOString(),
      environment: config.env,
      policies: {
        taxPolicyConfirmed: config.policies.taxPolicyConfirmed,
        accountingPolicyConfirmed: config.policies.accountingPolicyConfirmed,
        dataRetentionConfirmed: config.policies.dataRetentionConfirmed,
        propertyIdStrategy: config.policies.propertyIdStrategy,
        doorstepCashEnabled: config.policies.doorstepCashEnabled,
      },
    });
  });

  // Dedicated Database Readiness Endpoint (/ready)
  app.get('/ready', async (_req: Request, res: Response) => {
    try {
      // Bounded connectivity check with 2000ms timeout
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DATABASE_CONNECTION_TIMEOUT')), 2000)
      );
      await Promise.race([
        runtimePool.query('SELECT 1'),
        timeoutPromise,
      ]);

      res.status(200).json({
        status: 'READY',
        timestamp: new Date().toISOString(),
        database: 'CONNECTED',
      });
    } catch {
      res.status(503).json({
        status: 'NOT_READY',
        timestamp: new Date().toISOString(),
        database: 'UNAVAILABLE',
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'The database service is temporarily unavailable.',
        },
      });
    }
  });

  // API v1 Versioned Routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1', discoveryRoutes);
  app.use('/api/v1/tenants', tenantRoutes);
  app.use('/api/v1/properties', propertyRoutes);
  app.use('/api/v1/accounting', accountingRoutes);
  app.use('/api/v1/telemetry', telemetryRoutes);
  app.use('/api/v1/citizen/tracking', citizenTrackingRoutes);
  app.use('/api/v1/authority/tracking', authorityTrackingRoutes);
  app.use('/api/v1/tracking/fleet', authorityTrackingRoutes);
  app.use('/api/v1/payments', paymentRoutes);
  app.use('/api/v1/webhooks', webhookRoutes);
  app.use('/api/v1/billing', billingRoutes);
  app.use('/api/v1/driver', driverRoutes);
  app.use('/api/v1/driver/stops', stopLoggingRoutes);
  app.use('/api/v1/driver-stops', stopLoggingRoutes);
  app.use('/api/v1/complaints', complaintRoutes);
  app.use('/api/v1/schedules', scheduleRoutes);
  app.use('/api/v1/drivers', driverWorkforceRoutes);
  app.use('/api/v1/reference', referenceRoutes);
  app.use('/api/v1/compliance/evidence', complianceEvidenceRoutes);
  app.use('/api/v1/compliance', complianceWorkflowRoutes);

  // Serve built React/Vite frontend (frontend/dist) and SPA fallback for non-API GET routes
  const frontendDistDir = path.resolve(process.cwd(), 'frontend', 'dist');
  const frontendIndexHtml = path.join(frontendDistDir, 'index.html');
  if (fs.existsSync(frontendDistDir) && fs.existsSync(frontendIndexHtml)) {
    app.use(express.static(frontendDistDir));
    app.get(/^(?!\/api(?:\/|$)|\/health(?:\/|$)|\/ready(?:\/|$)).*/, (_req: Request, res: Response) => {
      res.sendFile(frontendIndexHtml);
    });
  }

  // Centralized Error Handling Middleware
  app.use(errorHandler);

  return app;
}

export const app = createApp();
