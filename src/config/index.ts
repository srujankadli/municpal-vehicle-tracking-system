import dotenv from 'dotenv';
import path from 'path';

// Load environment variables from .env file if present
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  trustProxyHops: number;
  cors: {
    allowedOrigins: string[];
  };
  jwt: {
    secret: string;
    expiresIn: string;
  };
  database: {
    url?: string;
    host: string;
    port: number;
    name: string;
    referenceName: string;
    complianceName: string;
    // Dedicated role separation per Phase 2 & 3 architecture
    roles: {
      admin: {
        user: string;
        password?: string;
      };
      migration: {
        user: string;
        password?: string;
      };
      runtime: {
        user: string;
        password?: string;
      };
    };
    maxConnections: number;
    idleTimeoutMillis: number;
  };
  // Six Outstanding Policy Areas - Configurable flags with unconfirmed/provisional statuses
  policies: {
    // 1. GST Status: Unconfirmed pending qualified municipal finance/tax counsel review
    taxPolicyConfirmed: boolean;
    taxDefaultRateBps: number | null; // e.g. 0 or 1800 basis points; null means unconfirmed
    taxPolicyNote: string;

    // 2. Accounting Policy: Revenue recognition timing and fee allocation pending CFO approval
    accountingPolicyConfirmed: boolean;
    revenueRecognitionTiming: 'ACCRUAL_AT_BILLING' | 'CASH_AT_CAPTURE' | null;
    gatewayFeeTreatment: 'OPERATING_EXPENSE' | 'CITIZEN_SURCHARGE' | null;

    // 3. Data Retention: Provisional engineering proposals pending legal/finance sign-off
    dataRetentionConfirmed: boolean;
    financialRetentionYears: number; // e.g. provisional 7 years
    citizenPiiRetentionYears: number; // e.g. provisional 3 years
    complaintLogRetentionDays: number; // e.g. provisional 180 days
    telemetryRetentionDays: number; // e.g. provisional 30 days

    // 4. Property Identifier Strategy: Configurable identifier resolution
    propertyIdStrategy: 'PLATFORM_GENERATED' | 'MUNICIPAL_PIN' | 'BIDIRECTIONAL_MAPPING';

    // 5. Complaint Photos & Privacy Redaction: Configurable policy
    complaintPhotosAllowed: boolean;
    complaintPhotosMandatory: boolean;
    complaintPhotoBlurringMandatory: boolean;

    // 6. ERP Settlement Boundary: Interface boundary configurable
    erpSettlementEnabled: boolean;
    erpExportFormat: 'JSON' | 'CSV' | 'NONE';

    // Doorstep cash collection strictly deactivated for pilot
    doorstepCashEnabled: boolean;
  };
  tracking: {
    currentFreshnessSeconds: number;
    staleFreshnessSeconds: number;
    futureDriftLimitSeconds: number;
    maxPayloadSizeBytes: number;
    maxSpeedKmh: number;
  };
  payments: {
    mockWebhookSecret: string;
    defaultCurrency: string;
    defaultGatewayProvider: string;
  };
  rateLimiting: {
    storeBackend: string;
    hmacSecret: string;
    redis?: {
      host: string;
      port: number;
      password?: string;
      tls: boolean;
      keyPrefix: string;
      connectTimeoutMs: number;
      commandTimeoutMs: number;
    };
  };
  compliance: {
    evidenceStorageDir: string;
    maxEvidenceSizeBytes: number;
    allowedMimeTypes: string[];
    maxImageDimension: number;
  };
}

function parseBoolean(val: string | undefined, defaultVal: boolean): boolean {
  if (val === undefined || val === '') return defaultVal;
  return val.toLowerCase() === 'true' || val === '1';
}

function parseNumber(val: string | undefined, defaultVal: number): number {
  if (val === undefined || val === '') return defaultVal;
  const parsed = parseInt(val, 10);
  return isNaN(parsed) ? defaultVal : parsed;
}

export function parseCorsOrigins(val: string | undefined, env: string = process.env.NODE_ENV || 'development'): string[] {
  if (val && val.trim().length > 0) {
    return val
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
  }
  if (env === 'production') {
    const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
    return renderUrl ? [renderUrl] : [];
  }
  // Safe default development & testing origins
  return [
    'http://localhost:5173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:3000',
    'https://citizen.municipal.gov.in',
  ];
}

export const config: AppConfig = {
  env: (process.env.NODE_ENV as AppConfig['env']) || 'development',
  port: parseNumber(process.env.PORT, 3000),
  trustProxyHops: parseNumber(process.env.TRUST_PROXY_HOPS, 0),
  cors: {
    allowedOrigins: parseCorsOrigins(process.env.CORS_ALLOWED_ORIGINS, (process.env.NODE_ENV as AppConfig['env']) || 'development'),
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'dev_insecure_jwt_secret_do_not_use_in_prod_min_32_chars!',
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  },
  database: {
    url: process.env.DATABASE_URL,
    get host() {
      return process.env.DB_HOST || 'localhost';
    },
    get port() {
      return parseNumber(process.env.DB_PORT, 5432);
    },
    get name() {
      return process.env.DB_NAME || 'waste_management_dev';
    },
    get referenceName() {
      return process.env.DB_REFERENCE_NAME || 'waste_management_utf8';
    },
    get complianceName() {
      return process.env.DB_COMPLIANCE_NAME || 'waste_operational_utf8';
    },
    roles: {
      admin: {
        get user() {
          return process.env.DB_ADMIN_USER || 'waste_dba_admin';
        },
        get password() {
          return process.env.DB_ADMIN_PASSWORD || 'dba_local_dev_secret_only';
        },
      },
      migration: {
        get user() {
          return process.env.DB_MIGRATION_USER || 'waste_migration_user';
        },
        get password() {
          return process.env.DB_MIGRATION_PASSWORD || 'migration_local_dev_secret_only';
        },
      },
      runtime: {
        get user() {
          return process.env.DB_APP_USER || 'waste_app_user';
        },
        get password() {
          return process.env.DB_APP_PASSWORD || 'app_local_dev_secret_only';
        },
      },
    },
    maxConnections: parseNumber(process.env.DB_POOL_MAX, 20),
    idleTimeoutMillis: parseNumber(process.env.DB_IDLE_TIMEOUT_MS, 30000),
  },
  policies: {
    // 1. GST Policy: UNCONFIRMED PENDING TAX COUNSEL REVIEW
    taxPolicyConfirmed: parseBoolean(process.env.TAX_POLICY_CONFIRMED, false),
    taxDefaultRateBps:
      parseBoolean(process.env.TAX_POLICY_CONFIRMED, false) && process.env.TAX_DEFAULT_RATE_BPS
        ? parseNumber(process.env.TAX_DEFAULT_RATE_BPS, 0)
        : null,
    taxPolicyNote: 'UNCONFIRMED_PENDING_MUNICIPAL_TAX_COUNSEL_REVIEW',

    // 2. Accounting Policy: ACCRUAL vs CASH pending CFO sign-off
    // When unconfirmed, timing and fee allocation are strictly null to prevent nominal defaults from silently driving postings
    accountingPolicyConfirmed: parseBoolean(process.env.ACCOUNTING_POLICY_CONFIRMED, false),
    revenueRecognitionTiming:
      parseBoolean(process.env.ACCOUNTING_POLICY_CONFIRMED, false) && process.env.REVENUE_RECOGNITION_TIMING
        ? (process.env.REVENUE_RECOGNITION_TIMING as 'ACCRUAL_AT_BILLING' | 'CASH_AT_CAPTURE')
        : null,
    gatewayFeeTreatment:
      parseBoolean(process.env.ACCOUNTING_POLICY_CONFIRMED, false) && process.env.GATEWAY_FEE_TREATMENT
        ? (process.env.GATEWAY_FEE_TREATMENT as 'OPERATING_EXPENSE' | 'CITIZEN_SURCHARGE')
        : null,

    // 3. Data Retention: PROVISIONAL PROPOSALS (not asserted statutory mandates)
    dataRetentionConfirmed: parseBoolean(process.env.DATA_RETENTION_CONFIRMED, false),
    financialRetentionYears: parseNumber(process.env.FINANCIAL_RETENTION_YEARS, 7),
    citizenPiiRetentionYears: parseNumber(process.env.CITIZEN_PII_RETENTION_YEARS, 3),
    complaintLogRetentionDays: parseNumber(process.env.COMPLAINT_LOG_RETENTION_DAYS, 180),
    telemetryRetentionDays: parseNumber(process.env.TELEMETRY_RETENTION_DAYS, 30),

    // 4. Property Identifier Strategy: Default to platform generated
    propertyIdStrategy: (process.env.PROPERTY_ID_STRATEGY as 'PLATFORM_GENERATED' | 'MUNICIPAL_PIN' | 'BIDIRECTIONAL_MAPPING') || 'PLATFORM_GENERATED',

    // 5. Complaint Photos & Privacy (Blurring not asserted as mandatory without policy confirmation)
    complaintPhotosAllowed: parseBoolean(process.env.COMPLAINT_PHOTOS_ALLOWED, true),
    complaintPhotosMandatory: parseBoolean(process.env.COMPLAINT_PHOTOS_MANDATORY, false),
    complaintPhotoBlurringMandatory: parseBoolean(process.env.COMPLAINT_PHOTO_BLURRING_MANDATORY, false),

    // 6. ERP Settlement Boundary (Interface boundary documented without inventing ERP rules)
    erpSettlementEnabled: parseBoolean(process.env.ERP_SETTLEMENT_ENABLED, false),
    erpExportFormat: (process.env.ERP_EXPORT_FORMAT as 'JSON' | 'CSV' | 'NONE') || 'NONE',

    // Doorstep cash collection strictly deactivated for pilot (defaults to false)
    doorstepCashEnabled: parseBoolean(process.env.DOORSTEP_CASH_ENABLED, false),
  },
  tracking: {
    currentFreshnessSeconds: parseNumber(process.env.TRACKING_CURRENT_SECONDS, 60),
    staleFreshnessSeconds: parseNumber(process.env.TRACKING_STALE_SECONDS, 300),
    futureDriftLimitSeconds: parseNumber(process.env.TRACKING_FUTURE_DRIFT_SECONDS, 30),
    maxPayloadSizeBytes: parseNumber(process.env.TRACKING_MAX_PAYLOAD_BYTES, 2048),
    maxSpeedKmh: parseNumber(process.env.TRACKING_MAX_SPEED_KMH, 140),
  },
  payments: {
    mockWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || 'dev_mock_webhook_secret_key_2026',
    defaultCurrency: process.env.PAYMENT_DEFAULT_CURRENCY || 'INR',
    defaultGatewayProvider: process.env.PAYMENT_DEFAULT_PROVIDER || 'MOCK_GATEWAY',
  },
  rateLimiting: {
    storeBackend: (process.env.RATE_LIMIT_STORE || 'memory').trim().toLowerCase(),
    hmacSecret: process.env.RATE_LIMIT_HMAC_SECRET || 'dev_rate_limit_hmac_secret_min_32_chars!',
    redis: {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: parseNumber(process.env.REDIS_PORT, 6379),
      password: process.env.REDIS_PASSWORD || undefined,
      tls: parseBoolean(process.env.REDIS_TLS, false),
      keyPrefix: process.env.REDIS_KEY_PREFIX || 'wm:rl:',
      connectTimeoutMs: parseNumber(process.env.REDIS_CONNECT_TIMEOUT_MS, 3000),
      commandTimeoutMs: parseNumber(process.env.REDIS_COMMAND_TIMEOUT_MS, 2000),
    },
  },
  compliance: {
    get evidenceStorageDir() {
      return process.env.COMPLIANCE_EVIDENCE_DIR || path.resolve(process.cwd(), 'uploads/compliance/evidence');
    },
    maxEvidenceSizeBytes: 5 * 1024 * 1024, // 5 MB
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maxImageDimension: 8192,
  },
};

/**
 * Validates configuration readiness for production deployment.
 * Fails fast if insecure development secrets, placeholders, or defaults are detected.
 */
export function validateProductionConfig(cfg: AppConfig = config): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  // Enforce supported rate limiting storage backend across all environments
  const validBackends = ['memory', 'redis'];
  if (cfg.rateLimiting && !validBackends.includes(cfg.rateLimiting.storeBackend)) {
    errors.push(
      `CRITICAL: Unsupported RATE_LIMIT_STORE backend '${cfg.rateLimiting.storeBackend}'. Supported backends: [${validBackends.join(', ')}].`
    );
  }

  if (cfg.rateLimiting?.storeBackend === 'redis') {
    if (!cfg.rateLimiting.redis?.host) {
      errors.push('CRITICAL: REDIS_HOST must be provided when RATE_LIMIT_STORE is set to redis.');
    }
    if (cfg.rateLimiting.redis?.port && (cfg.rateLimiting.redis.port < 1 || cfg.rateLimiting.redis.port > 65535)) {
      errors.push('CRITICAL: REDIS_PORT must be a valid port number between 1 and 65535.');
    }
  }

  if (cfg.env === 'production') {
    // 1. JWT Secret security
    const jwtSecret = cfg.jwt.secret || process.env.JWT_SECRET || '';
    if (!jwtSecret || jwtSecret.includes('dev_insecure') || jwtSecret.includes('local_dev') || jwtSecret.length < 32) {
      errors.push('CRITICAL: JWT_SECRET must be explicitly provided in production and contain at least 32 characters.');
    }

    // 2. Database credentials security (skip separate role passwords when using single-user DATABASE_URL)
    const hasDatabaseUrl = Boolean((cfg.database.url || process.env.DATABASE_URL || '').trim());
    if (!hasDatabaseUrl) {
      const appPassword = cfg.database.roles.runtime.password || process.env.DB_APP_PASSWORD;
      if (!appPassword || appPassword.includes('dev_secret') || appPassword.includes('local_dev')) {
        errors.push('CRITICAL: DB_APP_PASSWORD runtime database password must be securely configured.');
      }

      const migrationPassword = cfg.database.roles.migration.password || process.env.DB_MIGRATION_PASSWORD;
      if (!migrationPassword || migrationPassword.includes('dev_secret') || migrationPassword.includes('local_dev')) {
        errors.push('CRITICAL: DB_MIGRATION_PASSWORD migration database password must be securely configured.');
      }
    }

    // 3. Webhook secret
    const webhookSecret = cfg.payments.mockWebhookSecret || process.env.PAYMENT_WEBHOOK_SECRET;
    if (!webhookSecret || webhookSecret.includes('dev_mock')) {
      errors.push('CRITICAL: PAYMENT_WEBHOOK_SECRET must be explicitly configured with an authentic gateway secret in production.');
    }

    // 4. Doorstep cash strict pilot deactivation
    if (cfg.policies.doorstepCashEnabled) {
      errors.push('CRITICAL: Doorstep cash collection must remain deactivated for the pilot.');
    }

    // 5. CORS origin allowlist in production
    if (cfg.cors.allowedOrigins.length === 0) {
      errors.push('CRITICAL: CORS_ALLOWED_ORIGINS must be explicitly configured with at least one approved origin in production.');
    }

    // 6. Rate limiting HMAC secret
    const hmacSecret = cfg.rateLimiting?.hmacSecret || process.env.RATE_LIMIT_HMAC_SECRET || '';
    if (!hmacSecret || hmacSecret.includes('dev_rate_limit') || hmacSecret.length < 32) {
      errors.push('CRITICAL: RATE_LIMIT_HMAC_SECRET must be explicitly configured in production and contain at least 32 characters.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
