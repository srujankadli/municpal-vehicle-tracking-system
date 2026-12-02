/**
 * Centralized Sensitive-Data Redaction Engine
 *
 * Provides recursive deep redaction for objects, arrays, and error strings
 * before serialization to log collectors.
 */

// Safe operational property names that should never be redacted
const SAFE_EXACT_KEYS = new Set([
  'errorcode',
  'statuscode',
  'httpstatus',
  'event',
  'requestid',
  'tenantid',
  'userid',
  'service',
  'durationms',
  'timestamp',
  'level',
  'status',
  'method',
  'path',
  'ip',
  'audit',
  'reason',
  'action',
  'count',
]);

// Normalized sensitive field tokens (lowercase, stripped of underscores and hyphens)
const SENSITIVE_KEY_TOKENS = new Set([
  'password',
  'passwordhash',
  'newpassword',
  'oldpassword',
  'secret',
  'jwt',
  'token',
  'devicetoken',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'setcookie',
  'apikey',
  'sessionsecret',
  'webhooksecret',
  'otp',
  'passcode',
  'verificationcode',
  'authcode',
  'securitycode',
  'smscode',
  'resetcode',
  'challenge',
  'authchallenge',
  'pin',
  'bankaccount',
  'accountnumber',
  'bankaccountnumber',
  'ifsc',
  'ifsccode',
  'cvv',
  'pan',
  'cardnumber',
  'beneficiary',
  'beneficiaryid',
  'mobilenumber',
  'phone',
  'phonenumber',
  'email',
  'fullname',
  'address',
  'addressline',
  'residentialaddress',
  'aadhaar',
  'ssn',
  'databaseurl',
  'dbpassword',
  'dbadminpassword',
  'dbmigrationpassword',
  'dbapppassword',
  'connectionstring',
]);

const REDACTED_PLACEHOLDER = '[REDACTED]';

/**
 * Normalizes a field name for token comparison.
 * e.g., 'password_hash' -> 'passwordhash', 'X-Device-Token' -> 'xdevicetoken'
 */
export function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '');
}

/**
 * Checks if a given field name is considered sensitive.
 */
export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_EXACT_KEYS.has(normalized)) {
    return false;
  }
  if (SENSITIVE_KEY_TOKENS.has(normalized)) {
    return true;
  }
  // Check substring matches for common compound names (e.g. userPassword, adminToken, clientPhone)
  for (const token of SENSITIVE_KEY_TOKENS) {
    if (normalized.includes(token) && token.length >= 4) {
      return true;
    }
  }
  return false;
}

/**
 * Redacts known sensitive patterns inside raw strings (e.g., Bearer tokens, DB URIs, JWTs, emails, phone numbers, SQL constraint details).
 */
export function sanitizeString(val: string): string {
  if (typeof val !== 'string' || val.length === 0) {
    return val;
  }

  let sanitized = val;

  // 1. Redact Bearer tokens: 'Bearer <token>'
  sanitized = sanitized.replace(/Bearer\s+([A-Za-z0-9_\-.~+/=]+)/gi, 'Bearer [REDACTED]');

  // 2. Redact database connection URIs with credentials: postgresql://user:password@host...
  sanitized = sanitized.replace(
    /((?:postgres(?:ql)?|mysql|mongodb):\/\/[^:]+:)([^@]+)(@)/gi,
    '$1[REDACTED]$3'
  );

  // 3. Redact standalone JWT patterns: eyJ...
  sanitized = sanitized.replace(
    /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\b/g,
    '[REDACTED]'
  );

  // 4. Redact database unique constraint violation details: Key (mobile_number)=(+919876543210)
  sanitized = sanitized.replace(
    /Key\s*\(([^)]*(?:password|mobile|phone|email|token|account|pin)[^)]*)\)=\(([^)]+)\)/gi,
    'Key ($1)=([REDACTED])'
  );

  // 5. Redact email addresses in raw strings
  sanitized = sanitized.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED]'
  );

  // 6. Redact Indian phone numbers in raw strings (+919876543210 or 9876543210)
  sanitized = sanitized.replace(
    /(?:\+91[\-\s]?)?[6-9]\d{9}\b/g,
    '[REDACTED]'
  );

  return sanitized;
}

/**
 * Recursively redacts sensitive keys and values from arbitrary objects and arrays.
 * Handles circular references safely using WeakSet.
 */
export function redact(value: any, seen: WeakSet<object> = new WeakSet()): any {
  if (value === null || value === undefined) {
    return value;
  }

  // Primitive strings: sanitize against known embedded secret formats
  if (typeof value === 'string') {
    return sanitizeString(value);
  }

  // Other primitives (number, boolean, bigint, symbol)
  if (typeof value !== 'object') {
    return value;
  }

  // Prevent infinite recursion on circular objects
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  seen.add(value);

  // Handle Error instances: extract standard safe properties
  if (value instanceof Error) {
    const errorObj: Record<string, any> = {
      name: value.name,
      message: sanitizeString(value.message),
    };
    if (value.stack) {
      errorObj.stack = sanitizeString(value.stack);
    }
    // Copy any custom attached properties safely
    for (const key of Object.keys(value)) {
      if (key !== 'name' && key !== 'message' && key !== 'stack') {
        if (isSensitiveKey(key)) {
          errorObj[key] = REDACTED_PLACEHOLDER;
        } else {
          errorObj[key] = redact((value as any)[key], seen);
        }
      }
    }
    return errorObj;
  }

  // Handle Arrays
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen));
  }

  // Handle plain objects
  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      result[key] = REDACTED_PLACEHOLDER;
    } else {
      result[key] = redact(val, seen);
    }
  }

  return result;
}
