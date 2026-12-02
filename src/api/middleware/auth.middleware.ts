import { Request, Response, NextFunction } from 'express';
import { AuthService, TokenPayload } from '../../services/auth.service';
import { recordSecurityAudit } from '../../utils/audit-logger';

declare global {
  namespace Express {
    interface Request {
      user?: TokenPayload;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Authentication token is missing or malformed. Provide Bearer token in Authorization header.',
      },
    });
    return;
  }

  const token = authHeader.substring(7).trim();

  let payload: TokenPayload;
  try {
    payload = AuthService.verifyToken(token);
  } catch (err: any) {
    recordSecurityAudit({
      event: 'AUTH_TOKEN_INVALID',
      requestId: req.id,
      ip: req.ip,
      method: req.method,
      path: req.path,
      reason: err.message || 'Authentication token is invalid or expired.',
    });
    res.status(401).json({
      error: {
        code: 'INVALID_TOKEN',
        message: err.message || 'Authentication token is invalid or expired.',
      },
    });
    return;
  }

  // Authoritative database check: Verify referenced user exists and is active
  try {
    const accountStatus = await AuthService.getUserAccountStatus(payload.userId);

    if (!accountStatus.exists) {
      recordSecurityAudit({
        event: 'AUTH_USER_NOT_FOUND',
        requestId: req.id,
        userId: payload.userId,
        ip: req.ip,
        method: req.method,
        path: req.path,
        reason: 'Authenticated user account does not exist or has been deleted.',
      });
      res.status(401).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Authenticated user account does not exist or has been deleted.',
        },
      });
      return;
    }

    if (!accountStatus.isActive) {
      recordSecurityAudit({
        event: 'AUTH_USER_DEACTIVATED',
        requestId: req.id,
        userId: payload.userId,
        ip: req.ip,
        method: req.method,
        path: req.path,
        reason: 'Authenticated user account has been deactivated.',
      });
      res.status(403).json({
        error: {
          code: 'USER_DEACTIVATED',
          message: 'This user account has been deactivated.',
        },
      });
      return;
    }

    req.user = payload;
    next();
  } catch (dbErr: any) {
    // Fail-closed security rule: Never treat user as active if database is unavailable
    res.status(503).json({
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Authentication verification service is temporarily unavailable.',
      },
    });
  }
}
