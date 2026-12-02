import { Pool, PoolClient, PoolConfig, QueryResult, QueryResultRow } from 'pg';
import { config } from '../config';

let _runtimePool: Pool | null = null;
let _migrationPool: Pool | null = null;
let _adminPool: Pool | null = null;
let _referencePool: Pool | null = null;
let _compliancePool: Pool | null = null;

function buildPoolConfig(
  databaseName: string,
  role: 'runtime' | 'migration' | 'admin',
  overrides: Partial<PoolConfig> = {}
): PoolConfig {
  const dbUrl = (process.env.DATABASE_URL || config.database.url || '').trim();
  if (dbUrl) {
    const useSsl =
      config.env === 'production' ||
      Boolean(process.env.RENDER) ||
      dbUrl.includes('render.com') ||
      dbUrl.includes('sslmode=require');
    return {
      connectionString: dbUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      ...overrides,
    };
  }

  return {
    host: config.database.host,
    port: config.database.port,
    database: databaseName,
    user: config.database.roles[role].user,
    password: config.database.roles[role].password,
    ...overrides,
  };
}

export function getRuntimePool(): Pool {
  if (!_runtimePool) {
    _runtimePool = new Pool(
      buildPoolConfig(config.database.name, 'runtime', {
        max: config.database.maxConnections,
        idleTimeoutMillis: config.database.idleTimeoutMillis,
        connectionTimeoutMillis: 5000,
      })
    );
  }
  return _runtimePool;
}

export function getMigrationPool(): Pool {
  if (!_migrationPool) {
    _migrationPool = new Pool(
      buildPoolConfig(config.database.name, 'migration', {
        max: 5,
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 10000,
      })
    );
  }
  return _migrationPool;
}

export function getAdminPool(): Pool {
  if (!_adminPool) {
    _adminPool = new Pool(
      buildPoolConfig(config.database.name, 'admin', {
        max: 2,
        idleTimeoutMillis: 10000,
      })
    );
  }
  return _adminPool;
}

export function getReferencePool(): Pool {
  if (!_referencePool) {
    _referencePool = new Pool(
      buildPoolConfig(config.database.referenceName, 'runtime', {
        max: 5,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      })
    );
    _referencePool.on('error', (err) => {
      // Secure logging: never expose passwords or connection strings
      console.error('[DATABASE_REFERENCE_POOL_ERROR] Unexpected idle client error on reference pool:', err.message);
    });
  }
  return _referencePool;
}

export function getCompliancePool(): Pool {
  if (!_compliancePool) {
    _compliancePool = new Pool(
      buildPoolConfig(config.database.complianceName, 'runtime', {
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      })
    );
    _compliancePool.on('error', (err) => {
      // Secure logging: never expose passwords or connection strings
      console.error('[DATABASE_COMPLIANCE_POOL_ERROR] Unexpected idle client error on compliance pool:', err.message);
    });
  }
  return _compliancePool;
}

export async function resetPools(): Promise<void> {
  const promises: Promise<void>[] = [];
  if (_runtimePool) {
    promises.push(_runtimePool.end());
    _runtimePool = null;
  }
  if (_migrationPool) {
    promises.push(_migrationPool.end());
    _migrationPool = null;
  }
  if (_adminPool) {
    promises.push(_adminPool.end());
    _adminPool = null;
  }
  if (_referencePool) {
    promises.push(_referencePool.end().catch(() => {}));
    _referencePool = null;
  }
  if (_compliancePool) {
    promises.push(_compliancePool.end().catch(() => {}));
    _compliancePool = null;
  }
  await Promise.all(promises);
}

// Primary connection pool configured for unprivileged runtime role (waste_app_user)
export const runtimePool = new Proxy({} as Pool, {
  get(target, prop) {
    if ((target as any)[prop] !== undefined) {
      return (target as any)[prop];
    }
    const p = getRuntimePool();
    const val = (p as any)[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
  set(target, prop, value) {
    (target as any)[prop] = value;
    return true;
  },
});

// Dedicated migration pool configured for schema owner (waste_migration_user)
export const migrationPool = new Proxy({} as Pool, {
  get(target, prop) {
    const p = getMigrationPool();
    const val = (p as any)[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
});

// Dedicated administrative pool (waste_dba_admin) for out-of-band operations
export const adminPool = new Proxy({} as Pool, {
  get(target, prop) {
    const p = getAdminPool();
    const val = (p as any)[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
});

// Dedicated reference pool configured for read-only municipal boundaries (waste_management_utf8)
export const referencePool = new Proxy({} as Pool, {
  get(target, prop) {
    if ((target as any)[prop] !== undefined) {
      return (target as any)[prop];
    }
    const p = getReferencePool();
    const val = (p as any)[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
  set(target, prop, value) {
    (target as any)[prop] = value;
    return true;
  },
});

// Dedicated compliance pool configured for operational compliance and evidence (waste_operational_utf8)
export const compliancePool = new Proxy({} as Pool, {
  get(target, prop) {
    if ((target as any)[prop] !== undefined) {
      return (target as any)[prop];
    }
    const p = getCompliancePool();
    const val = (p as any)[prop];
    return typeof val === 'function' ? val.bind(p) : val;
  },
  set(target, prop, value) {
    (target as any)[prop] = value;
    return true;
  },
});

/**
 * Execute a query with tenant context inside a dedicated transaction.
 * Strictly sets transaction-local context (`set_config('app.current_tenant_id', $1, true)`)
 * ensuring that connection pooling reuse never leaks tenant state.
 */
export async function withTenantTransaction<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>,
  pool: Pool = runtimePool
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Set transaction-local tenant context (is_local = true)
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

    const result = await fn(client);

    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // Ignore rollback errors during failed connections
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Execute a query without tenant context (for public discovery, authentication, etc.)
 */
export async function query<R extends QueryResultRow = any>(
  text: string,
  params?: any[],
  pool: Pool = runtimePool
): Promise<QueryResult<R>> {
  return pool.query<R>(text, params);
}

/**
 * Execute a query with tenant context inside a dedicated transaction in the compliance database (waste_operational_utf8).
 * Sets transaction-local tenant, user, and role context to enforce RLS policies strictly.
 */
export async function withComplianceTransaction<T>(
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>,
  userContext?: { userId: string; roleName: string }
): Promise<T> {
  const client = await compliancePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    if (userContext) {
      await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userContext.userId]);
      await client.query(`SELECT set_config('app.current_user_role', $1, true)`, [userContext.roleName]);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}
