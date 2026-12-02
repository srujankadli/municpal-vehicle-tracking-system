import { Router, Request, Response, NextFunction } from 'express';
import { AuthService } from '../../services/auth.service';
import { requireAuth } from '../middleware/auth.middleware';
import { authRateLimiter, authAccountRateLimiter } from '../middleware/rate-limit.middleware';
import { query, withTenantTransaction } from '../../db/pool';
import { recordSecurityAudit } from '../../utils/audit-logger';

const router = Router();

/**
 * POST /api/v1/auth/login
 * Public authentication using mobile number and password.
 * Protected by dual-layer rate limiting: IP-based flood defense and account-level HMAC brute-force defense.
 */
router.post('/login', authRateLimiter, authAccountRateLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { mobileNumber, password } = req.body;

    if (!mobileNumber || !password || typeof mobileNumber !== 'string' || typeof password !== 'string') {
      res.status(400).json({
        error: {
          code: 'INVALID_CREDENTIALS_PAYLOAD',
          message: 'Both mobileNumber and password are required and must be valid strings.',
        },
      });
      return;
    }

    const { rows } = await query(
      'SELECT id, mobile_number, password_hash, full_name, is_active FROM users WHERE mobile_number = $1',
      [mobileNumber.trim()]
    );

    if (rows.length === 0) {
      recordSecurityAudit({
        event: 'AUTH_LOGIN_FAILURE',
        requestId: req.id,
        ip: req.ip,
        method: req.method,
        path: req.path,
        reason: 'User not found',
      });
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid mobile number or password.',
        },
      });
      return;
    }

    const user = rows[0];

    if (!user.is_active) {
      recordSecurityAudit({
        event: 'AUTH_USER_DEACTIVATED',
        requestId: req.id,
        userId: user.id,
        ip: req.ip,
        method: req.method,
        path: req.path,
        reason: 'Deactivated account attempted login',
      });
      res.status(403).json({
        error: {
          code: 'USER_DEACTIVATED',
          message: 'This user account has been deactivated.',
        },
      });
      return;
    }

    const isValid = await AuthService.verifyPassword(password, user.password_hash);
    if (!isValid) {
      recordSecurityAudit({
        event: 'AUTH_LOGIN_FAILURE',
        requestId: req.id,
        userId: user.id,
        ip: req.ip,
        method: req.method,
        path: req.path,
        reason: 'Invalid password',
      });
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid mobile number or password.',
        },
      });
      return;
    }

    const token = AuthService.generateToken({
      userId: user.id,
      mobileNumber: user.mobile_number,
    });

    const memberships = await AuthService.getUserMemberships(user.id);

    recordSecurityAudit({
      event: 'AUTH_LOGIN_SUCCESS',
      requestId: req.id,
      userId: user.id,
      ip: req.ip,
      method: req.method,
      path: req.path,
    });

    res.json({
      token,
      user: {
        id: user.id,
        mobileNumber: user.mobile_number,
        fullName: user.full_name,
      },
      memberships,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/auth/register
 * Compulsory citizen property registration under municipal solid waste management bylaws.
 */
router.post('/register', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { fullName, mobileNumber, password, addressLine, propertyType, localityId } = req.body;

    if (!fullName || !mobileNumber || !password || !addressLine) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Full Name, Mobile Number, Password, and Address Line are required.',
        },
      });
      return;
    }

    const cleanMobile = mobileNumber.trim();
    const existing = await query('SELECT id FROM users WHERE mobile_number = $1', [cleanMobile]);
    if (existing.rows.length > 0) {
      res.status(409).json({
        error: {
          code: 'USER_ALREADY_EXISTS',
          message: 'An account with this mobile number already exists. Please sign in.',
        },
      });
      return;
    }

    const hash = await AuthService.hashPassword(password);

    // Pick default active tenant (BCCC)
    const tenantRes = await query('SELECT id FROM tenants WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1');
    const tenantId = tenantRes.rows[0]?.id;

    const roleRes = await query("SELECT id FROM user_roles WHERE role_name = 'CITIZEN'");
    const citizenRoleId = roleRes.rows[0]?.id;

    // 1. Insert user (in users table, no tenant RLS)
    const userRes = await query(
      `INSERT INTO users (mobile_number, password_hash, full_name, is_active)
       VALUES ($1, $2, $3, TRUE)
       RETURNING id, mobile_number, full_name`,
      [cleanMobile, hash, fullName.trim()]
    );
    const newUser = userRes.rows[0];

    // 2. Wrap tenant-isolated records (user_tenant_memberships, properties, households, household_occupants)
    // inside withTenantTransaction with provisioning authority so transaction-local context satisfies RLS
    const { newProperty, newHh } = await withTenantTransaction(tenantId, async (client) => {
      await client.query(`SELECT set_config('app.current_user_role', 'SUPER_ADMIN', true)`);
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [newUser.id]);

      let targetLocalityId = localityId;
      if (!targetLocalityId) {
        const allLocsRes = await client.query<{
          id: string;
          locality_name: string;
          ward_name: string;
        }>(
          `SELECT l.id, l.locality_name, w.ward_name
           FROM localities l
           JOIN wards w ON l.ward_id = w.id
           WHERE l.tenant_id = $1
           ORDER BY l.created_at ASC`,
          [tenantId]
        );

        const normalizedAddr = addressLine
          .toLowerCase()
          .replace(/marathalli/g, 'marathahalli')
          .replace(/malleswaram/g, 'malleshwaram')
          .replace(/k\.?\s*r\.?\s*puram/g, 'kr puram')
          .replace(/e-?city/g, 'electronic city')
          .replace(/kasturinagar/g, 'kasturi nagar');

        const matchedLoc = allLocsRes.rows.find((row) => {
          const locTokens = row.locality_name.toLowerCase().split(/[\s,/()-]+/).filter((t) => t.length >= 3);
          const wardTokens = row.ward_name.toLowerCase().split(/[\s,/()-]+/).filter((t) => t.length >= 3 && t !== 'ward');
          return [...locTokens, ...wardTokens].some((token) => normalizedAddr.includes(token));
        });

        targetLocalityId = matchedLoc?.id || allLocsRes.rows[0]?.id;
      }

      await client.query(
        `INSERT INTO user_tenant_memberships (tenant_id, user_id, role_id, is_active)
         VALUES ($1, $2, $3, TRUE)`,
        [tenantId, newUser.id, citizenRoleId]
      );

      const propIdStr = 'PROP-REG-' + Math.floor(100000 + Math.random() * 900000);
      const propRes = await client.query(
        `INSERT INTO properties (tenant_id, locality_id, citizen_user_id, property_identifier, property_type, address_line, is_active, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE)
         RETURNING id, property_identifier`,
        [tenantId, targetLocalityId, newUser.id, propIdStr, propertyType || 'RESIDENTIAL', addressLine.trim()]
      );
      const p = propRes.rows[0];

      const hhIdStr = 'HH-REG-' + Math.floor(100000 + Math.random() * 900000);
      const hhRes = await client.query(
        `INSERT INTO households (tenant_id, property_id, household_identifier, unit_number, occupancy_type, is_active)
         VALUES ($1, $2, $3, 'MAIN', 'RESIDENTIAL_SINGLE', TRUE)
         RETURNING id, household_identifier`,
        [tenantId, p.id, hhIdStr]
      );
      const h = hhRes.rows[0];

      await client.query(
        `INSERT INTO household_occupants (tenant_id, household_id, citizen_user_id, occupancy_role, is_billing_contact, can_submit_appeals)
         VALUES ($1, $2, $3, 'PRIMARY_RESIDENT', TRUE, TRUE)`,
        [tenantId, h.id, newUser.id]
      );

      return { newProperty: p, newHh: h };
    });

    const token = AuthService.generateToken({
      userId: newUser.id,
      mobileNumber: newUser.mobile_number,
    });

    const memberships = await AuthService.getUserMemberships(newUser.id);

    res.status(201).json({
      status: 'SUCCESS',
      token,
      user: {
        id: newUser.id,
        mobileNumber: newUser.mobile_number,
        fullName: newUser.full_name,
      },
      property: newProperty,
      household: newHh,
      memberships,
      message: 'Citizen property registration successfully completed under municipal mandate.',
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/auth/me
 * Authenticated user profile and tenant memberships
 */
router.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { rows } = await query(
      'SELECT id, mobile_number, full_name, email, is_active, created_at FROM users WHERE id = $1',
      [userId]
    );

    if (rows.length === 0) {
      res.status(404).json({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'User profile not found.',
        },
      });
      return;
    }

    const memberships = await AuthService.getUserMemberships(userId);

    res.json({
      user: rows[0],
      memberships,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
