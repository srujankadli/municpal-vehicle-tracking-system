import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import request from 'supertest';
import { app } from '../src/app';
import { createLoggerInstance, SERVICE_NAME } from '../src/utils/logger';
import { redact, sanitizeString, isSensitiveKey, normalizeKey } from '../src/utils/redactor';
import { resolveRequestId } from '../src/api/middleware/request-logger.middleware';
import { recordSecurityAudit } from '../src/utils/audit-logger';

// Helper to create a dedicated logger writing to a memory stream for exact serialized inspection
function createCapturingLogger() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });

  const testLogger = createLoggerInstance({ level: 'debug' }, stream);

  return {
    testLogger,
    getRawOutput: () => chunks.join(''),
    getLines: () => chunks.join('').split('\n').filter(Boolean),
    getRecords: () => chunks.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    clear: () => { chunks.length = 0; },
  };
}

describe('Phase 9K.7C: Structured JSON Logging and PII Redaction', () => {

  // 1. Log records are valid single-line JSON
  it('Scenario 1: emits valid, single-line JSON records', () => {
    const capture = createCapturingLogger();
    capture.testLogger.info({ event: 'TEST_EVENT_1', detail: 'Single line log check' }, 'Message 1');
    capture.testLogger.warn({ event: 'TEST_EVENT_2', detail: 'Multi\nline\nbreak in value' }, 'Message 2');
    capture.testLogger.error({ event: 'TEST_EVENT_3', detail: 'Error log check' }, 'Message 3');

    const lines = capture.getLines();
    assert.strictEqual(lines.length, 3, 'Must emit exactly 3 single-line log records');

    for (const line of lines) {
      assert.ok(!line.includes('\r'), 'Log line must not contain carriage returns');
      const parsed = JSON.parse(line);
      assert.ok(typeof parsed === 'object' && parsed !== null, 'Every line must parse as a valid JSON object');
    }
  });

  // 2. Required timestamp, severity level, event, and service fields are present
  it('Scenario 2: includes required timestamp, severity level, service, and event fields', () => {
    const capture = createCapturingLogger();
    capture.testLogger.info({ event: 'SYSTEM_STARTUP', version: '1.0.0' }, 'System initialized');

    const records = capture.getRecords();
    assert.strictEqual(records.length, 1);
    const rec = records[0];

    assert.strictEqual(rec.service, SERVICE_NAME, 'Service identifier must match waste-management-platform');
    assert.strictEqual(rec.level, 'info', 'Severity level must be formatted as lowercase label');
    assert.strictEqual(rec.event, 'SYSTEM_STARTUP', 'Event name must be preserved');
    assert.ok(rec.timestamp, 'Timestamp must be present');
    assert.ok(!isNaN(Date.parse(rec.timestamp)), 'Timestamp must be a valid ISO 8601 string');
  });

  // 3. Passwords are redacted in nested objects
  it('Scenario 3: redacts passwords, password hashes, and new passwords in nested objects', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_SECRET_PASS = 'SyntheticUserPass!2026';
    const SYNTHETIC_HASH = '$2b$10$abcdef1234567890abcdef1234567890abcdef1234567890';
    const SYNTHETIC_NEW_PASS = 'NewSuperSecretPass#9988';

    capture.testLogger.info({
      event: 'USER_PROFILE_UPDATE',
      user: {
        id: 'usr-123',
        auth: {
          password: SYNTHETIC_SECRET_PASS,
          passwordHash: SYNTHETIC_HASH,
          new_password: SYNTHETIC_NEW_PASS,
        },
      },
    }, 'User updated profile');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_SECRET_PASS), 'Synthetic password must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_HASH), 'Synthetic password hash must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_NEW_PASS), 'Synthetic new password must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.user.auth.password, '[REDACTED]');
    assert.strictEqual(rec.user.auth.passwordHash, '[REDACTED]');
    assert.strictEqual(rec.user.auth.new_password, '[REDACTED]');
    assert.strictEqual(rec.user.id, 'usr-123', 'Safe identifiers must be preserved');
  });

  // 4. Authorization headers and JWTs are redacted
  it('Scenario 4: redacts authorization headers, cookies, and standalone JWTs', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_BEARER = 'Bearer synthetic-alpha-secret-token-xyz';
    const SYNTHETIC_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c3ItMTIzIn0.synthetic_signature_abcdef12345';
    const SYNTHETIC_COOKIE = 'sessionId=sess_synthetic_secret_cookie_9988; secure; HttpOnly';

    capture.testLogger.warn({
      event: 'INSPECT_HEADERS',
      headers: {
        authorization: SYNTHETIC_BEARER,
        cookie: SYNTHETIC_COOKIE,
        'set-cookie': SYNTHETIC_COOKIE,
      },
      messageWithJwt: `Authentication token received: ${SYNTHETIC_JWT}`,
    }, 'Inspecting request headers');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes('synthetic-alpha-secret-token-xyz'), 'Bearer token value must NOT be in serialized logs');
    assert.ok(!raw.includes('synthetic_signature_abcdef12345'), 'JWT signature must NOT be in serialized logs');
    assert.ok(!raw.includes('sess_synthetic_secret_cookie_9988'), 'Cookie value must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.headers.authorization, '[REDACTED]');
    assert.strictEqual(rec.headers.cookie, '[REDACTED]');
    assert.strictEqual(rec.headers['set-cookie'], '[REDACTED]');
    assert.ok(rec.messageWithJwt.includes('[REDACTED]'), 'JWT in message string must be redacted');
  });

  // 5. OTPs and verification codes are redacted
  it('Scenario 5: redacts OTPs, verification codes, and authentication challenges', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_OTP = '987654';
    const SYNTHETIC_CODE = '883311';
    const SYNTHETIC_CHALLENGE = 'challenge_secret_token_1122';

    capture.testLogger.info({
      event: 'MFA_VERIFICATION',
      otp: SYNTHETIC_OTP,
      verificationCode: SYNTHETIC_CODE,
      authChallenge: SYNTHETIC_CHALLENGE,
    }, 'MFA verification initiated');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_OTP), 'Synthetic OTP must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_CODE), 'Synthetic verification code must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_CHALLENGE), 'Synthetic challenge must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.otp, '[REDACTED]');
    assert.strictEqual(rec.verificationCode, '[REDACTED]');
    assert.strictEqual(rec.authChallenge, '[REDACTED]');
  });

  // 6. Bank details and account credentials are not emitted
  it('Scenario 6: redacts bank account numbers, IFSC codes, CVVs, and payment credentials', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_BANK_ACC = '9876543210123456';
    const SYNTHETIC_IFSC = 'SBIN0001234';
    const SYNTHETIC_CVV = '987';
    const SYNTHETIC_PAN = 'ABCDE1234F';

    capture.testLogger.info({
      event: 'DISBURSEMENT_INITIATED',
      disbursement: {
        accountNumber: SYNTHETIC_BANK_ACC,
        ifscCode: SYNTHETIC_IFSC,
        cvv: SYNTHETIC_CVV,
        pan: SYNTHETIC_PAN,
        beneficiaryId: 'benef-xyz-777',
      },
    }, 'Disbursement payload processed');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_BANK_ACC), 'Bank account number must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_IFSC), 'IFSC code must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_CVV), 'CVV must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_PAN), 'PAN must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.disbursement.accountNumber, '[REDACTED]');
    assert.strictEqual(rec.disbursement.ifscCode, '[REDACTED]');
    assert.strictEqual(rec.disbursement.cvv, '[REDACTED]');
    assert.strictEqual(rec.disbursement.pan, '[REDACTED]');
  });

  // 7. Phone numbers, email addresses, and residential addresses are redacted
  it('Scenario 7: redacts phone numbers, email addresses, and residential addresses', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_PHONE = '+919876543210';
    const SYNTHETIC_EMAIL = 'citizen.test@municipality.gov.in';
    const SYNTHETIC_ADDRESS = 'Flat 402, Green Valley Apartments, Ward 7';
    const SYNTHETIC_FULL_NAME = 'Citizen Jane Doe';

    capture.testLogger.info({
      event: 'CITIZEN_REGISTRATION',
      citizen: {
        mobileNumber: SYNTHETIC_PHONE,
        email: SYNTHETIC_EMAIL,
        residentialAddress: SYNTHETIC_ADDRESS,
        fullName: SYNTHETIC_FULL_NAME,
      },
      summary: `Contact email was ${SYNTHETIC_EMAIL} and mobile was ${SYNTHETIC_PHONE}`,
    }, 'Citizen record created');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_PHONE), 'Phone number must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_EMAIL), 'Email address must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_ADDRESS), 'Residential address must NOT be in serialized logs');
    assert.ok(!raw.includes(SYNTHETIC_FULL_NAME), 'Full name must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.citizen.mobileNumber, '[REDACTED]');
    assert.strictEqual(rec.citizen.email, '[REDACTED]');
    assert.strictEqual(rec.citizen.residentialAddress, '[REDACTED]');
    assert.strictEqual(rec.citizen.fullName, '[REDACTED]');
    assert.ok(!rec.summary.includes(SYNTHETIC_EMAIL), 'Email in summary string must be redacted');
  });

  // 8. Redaction handles case variants and naming conventions (camelCase, snake_case, hyphenated)
  it('Scenario 8: handles case variants (camelCase, snake_case, hyphenated, UPPERCASE)', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_SECRET = 'SyntheticSecretValue#42';

    capture.testLogger.info({
      event: 'KEY_VARIATION_TEST',
      passwordHash: SYNTHETIC_SECRET,
      password_hash: SYNTHETIC_SECRET,
      PASSWORD_HASH: SYNTHETIC_SECRET,
      'x-auth-token': SYNTHETIC_SECRET,
      'X-API-KEY': SYNTHETIC_SECRET,
      new_password: SYNTHETIC_SECRET,
      'new-password': SYNTHETIC_SECRET,
      bank_account_number: SYNTHETIC_SECRET,
    }, 'Testing key variations');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_SECRET), 'Secret value must NOT appear under any key naming variant');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.passwordHash, '[REDACTED]');
    assert.strictEqual(rec.password_hash, '[REDACTED]');
    assert.strictEqual(rec.PASSWORD_HASH, '[REDACTED]');
    assert.strictEqual(rec['x-auth-token'], '[REDACTED]');
    assert.strictEqual(rec['X-API-KEY'], '[REDACTED]');
    assert.strictEqual(rec.new_password, '[REDACTED]');
    assert.strictEqual(rec['new-password'], '[REDACTED]');
    assert.strictEqual(rec.bank_account_number, '[REDACTED]');
  });

  // 9. Sensitive values in nested error objects are not leaked
  it('Scenario 9: does not leak sensitive values attached to error objects', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_DB_PASS = 'synthetic_error_db_pass_123';

    const testError = new Error('Database query execution failed');
    (testError as any).dbPassword = SYNTHETIC_DB_PASS;
    (testError as any).secretToken = 'token-leak-attempt';

    capture.testLogger.error({
      event: 'UNHANDLED_ERROR',
      err: testError,
    }, 'An error occurred during query execution');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_DB_PASS), 'Secret attached to error object must NOT be serialized');
    assert.ok(!raw.includes('token-leak-attempt'), 'Token attached to error object must NOT be serialized');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.err.name, 'Error');
    assert.strictEqual(rec.err.dbPassword, '[REDACTED]');
    assert.strictEqual(rec.err.secretToken, '[REDACTED]');
  });

  // 10. Sensitive values in database error messages are not leaked
  it('Scenario 10: sanitizes database connection strings and SQL constraint details in error messages', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_PASS = 'db_synthetic_super_secret_password';
    const dbUri = `Connection to postgresql://waste_app_user:${SYNTHETIC_PASS}@127.0.0.1:5432/waste_db failed.`;
    const constraintError = 'duplicate key value violates unique constraint "users_mobile_number_key" Key (mobile_number)=(+919876543210) already exists.';

    capture.testLogger.error({
      event: 'DATABASE_ERROR',
      connectionError: dbUri,
      constraintViolation: constraintError,
    }, 'Database operation failed');

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_PASS), 'Database URI password must NOT be in serialized logs');
    assert.ok(!raw.includes('+919876543210'), 'Violated mobile number in constraint error must NOT be in serialized logs');

    const rec = capture.getRecords()[0];
    assert.ok(rec.connectionError.includes('[REDACTED]'), 'Database URI password must be replaced with [REDACTED]');
    assert.ok(rec.constraintViolation.includes('[REDACTED]'), 'Unique key violation value must be replaced with [REDACTED]');
  });

  // 11. Raw query strings and request bodies are not logged in HTTP completion
  it('Scenario 11: does not log raw query strings or request bodies in HTTP completion logs', async () => {
    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    (process.stdout as any).write = (chunk: any, encoding: any, callback: any) => {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString());
      return origWrite(chunk, encoding, callback);
    };

    try {
      const res = await request(app)
        .get('/health?secretToken=sensitive-token-val&phone=9876543210')
        .expect(200);

      assert.ok(res.headers['x-request-id'], 'Response must include X-Request-Id header');
      assert.strictEqual(res.body.status, 'UP');
    } finally {
      process.stdout.write = origWrite;
    }

    const stdout = chunks.join('');
    assert.ok(!stdout.includes('sensitive-token-val'), 'Query parameter secretToken must NOT appear in serialized log output');
    assert.ok(!stdout.includes('9876543210'), 'Query parameter phone must NOT appear in serialized log output');
  });

  // 12. Request IDs are generated or validated safely
  it('Scenario 12: validates client request IDs safely and generates UUIDs for untrusted values', () => {
    // Valid alphanumeric with hyphens (within 8-64 chars)
    const validId = 'custom-request-id-1234567890';
    assert.strictEqual(resolveRequestId(validId), validId, 'Valid client request ID must be preserved');

    // Invalid / hostile request IDs: must be rejected and replaced with safe UUID
    const hostileInjection = '<script>alert("xss")</script>';
    const safeGenerated1 = resolveRequestId(hostileInjection);
    assert.notStrictEqual(safeGenerated1, hostileInjection, 'Hostile request ID must NOT be accepted');
    assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(safeGenerated1), 'Must generate valid UUID v4');

    // Excessively long ID (overflow attempt)
    const longId = 'a'.repeat(200);
    const safeGenerated2 = resolveRequestId(longId);
    assert.notStrictEqual(safeGenerated2, longId, 'Oversized request ID must be rejected');

    // Undefined header: generates fresh UUID
    const safeGenerated3 = resolveRequestId(undefined);
    assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(safeGenerated3));
  });

  // 13. Error logs retain useful, sanitized diagnostic context
  it('Scenario 13: error logs retain sanitized diagnostic context without leaking sensitive data', () => {
    const capture = createCapturingLogger();
    capture.testLogger.error({
      event: 'API_ERROR',
      requestId: 'req-safe-correlation-123',
      method: 'POST',
      path: '/api/v1/auth/login',
      statusCode: 401,
      errorCode: 'INVALID_CREDENTIALS',
      errorMessage: 'Invalid mobile number or password.',
    }, 'Authentication request failed');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.event, 'API_ERROR');
    assert.strictEqual(rec.requestId, 'req-safe-correlation-123');
    assert.strictEqual(rec.method, 'POST');
    assert.strictEqual(rec.path, '/api/v1/auth/login');
    assert.strictEqual(rec.statusCode, 401);
    assert.strictEqual(rec.errorCode, 'INVALID_CREDENTIALS', 'Legitimate error code must NOT be redacted');
    assert.strictEqual(rec.errorMessage, 'Invalid mobile number or password.');
  });

  // 14. Client-facing error responses do not disclose stack traces or secrets
  it('Scenario 14: client-facing error responses are generic and do not disclose stack traces or secrets', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{ "invalid_json": ') // malformed JSON syntax
      .expect(400);

    assert.ok(res.body.error, 'Response must have structured error');
    assert.strictEqual(res.body.error.code, 'MALFORMED_JSON');
    assert.ok(!res.body.error.stack, 'Client error response must NEVER contain stack traces');
    assert.ok(!JSON.stringify(res.body).includes('password'), 'Client error must not contain password field');
  });

  // 15. Logging does not break normal request processing when an unexpected logging failure occurs
  it('Scenario 15: logging handles circular references and does not break execution', () => {
    const capture = createCapturingLogger();

    // Create a circular structure
    const circularObj: any = { name: 'circular-test', count: 42 };
    circularObj.self = circularObj;

    assert.doesNotThrow(() => {
      capture.testLogger.info({
        event: 'CIRCULAR_REFERENCE_EVENT',
        data: circularObj,
      }, 'Circular object logged');
    }, 'Logging circular reference must never throw or crash the application');

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.event, 'CIRCULAR_REFERENCE_EVENT');
    assert.strictEqual(rec.data.self, '[CIRCULAR]', 'Circular reference must be safely marked');
    assert.strictEqual(rec.data.count, 42);
  });

  // Additional Security Audit Event Verification
  it('Scenario 16: recordSecurityAudit emits sanitized security events', () => {
    const capture = createCapturingLogger();
    const SYNTHETIC_SECRET_PASS = 'AttemptedSecretPassword!99';

    recordSecurityAudit({
      event: 'AUTH_LOGIN_FAILURE',
      requestId: 'req-audit-123',
      ip: '127.0.0.1',
      password: SYNTHETIC_SECRET_PASS,
      reason: 'Invalid credentials provided',
    }, capture.testLogger);

    const raw = capture.getRawOutput();
    assert.ok(!raw.includes(SYNTHETIC_SECRET_PASS), 'Sensitive password must NOT appear in security audit log output');
    assert.ok(raw.includes('[REDACTED]'), 'Redacted placeholder must appear');
    assert.ok(raw.includes('AUTH_LOGIN_FAILURE'));

    const rec = capture.getRecords()[0];
    assert.strictEqual(rec.audit, true);
    assert.strictEqual(rec.event, 'AUTH_LOGIN_FAILURE');
    assert.strictEqual(rec.password, '[REDACTED]');
    assert.strictEqual(rec.requestId, 'req-audit-123');
  });
});
