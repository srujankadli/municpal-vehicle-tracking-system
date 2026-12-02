import { Logger } from 'pino';
import { logger } from './logger';
import { redact } from './redactor';

export type SecurityAuditEvent =
  | 'AUTH_LOGIN_SUCCESS'
  | 'AUTH_LOGIN_FAILURE'
  | 'AUTH_TOKEN_INVALID'
  | 'AUTH_USER_DEACTIVATED'
  | 'AUTH_USER_NOT_FOUND'
  | 'AUTHORIZATION_DENIED'
  | 'TENANT_BOUNDARY_VIOLATION'
  | 'RATE_LIMIT_EXCEEDED'
  | 'SYSTEM_SECURITY_ERROR';

export interface SecurityAuditContext {
  event: SecurityAuditEvent;
  requestId?: string;
  userId?: string;
  tenantId?: string;
  ip?: string;
  method?: string;
  path?: string;
  reason?: string;
  [key: string]: any;
}

/**
 * Emits sanitized security audit events for compliance, security investigation,
 * and operational alerting. Never logs credentials, tokens, or PII.
 */
export function recordSecurityAudit(context: SecurityAuditContext, targetLogger: Logger = logger): void {
  const sanitizedContext = redact({
    audit: true,
    ...context,
  });

  const message = `[SECURITY_AUDIT] ${context.event}${context.reason ? `: ${context.reason}` : ''}`;

  switch (context.event) {
    case 'AUTH_LOGIN_SUCCESS':
      targetLogger.info(sanitizedContext, message);
      break;
    case 'AUTH_LOGIN_FAILURE':
    case 'AUTH_TOKEN_INVALID':
    case 'AUTH_USER_DEACTIVATED':
    case 'AUTH_USER_NOT_FOUND':
    case 'AUTHORIZATION_DENIED':
    case 'TENANT_BOUNDARY_VIOLATION':
    case 'RATE_LIMIT_EXCEEDED':
      targetLogger.warn(sanitizedContext, message);
      break;
    case 'SYSTEM_SECURITY_ERROR':
    default:
      targetLogger.error(sanitizedContext, message);
      break;
  }
}
