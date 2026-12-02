import fs from 'fs';
import path from 'path';
import { Client } from 'pg';
import { config } from '../config';
import { resetPools } from './pool';

export interface BootstrapOptions {
  /**
   * Existing cluster administrator account used to connect to PostgreSQL to provision roles.
   * On a fresh cluster, this is typically 'postgres'.
   * Defaults to BOOTSTRAP_ADMIN_USER || DB_BOOTSTRAP_USER || config.database.roles.admin.user.
   */
  bootstrapUser?: string;
  /**
   * Password for the cluster administrator account.
   */
  bootstrapPassword?: string;
  /**
   * Whether to rotate/reset passwords if the target application roles already exist.
   * Default is false (preserves existing credentials on repeated bootstrap runs).
   */
  rotateExistingPasswords?: boolean;
  /**
   * Whether to reset and end global connection pools on completion.
   */
  endPool?: boolean;
}

/**
 * Validates that credentials configured for the tripartite roles meet production security requirements.
 */
export function validateBootstrapCredentials(cfg = config): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  const dbaPassword = cfg.database.roles.admin.password || process.env.DB_ADMIN_PASSWORD || '';
  const migrationPassword = cfg.database.roles.migration.password || process.env.DB_MIGRATION_PASSWORD || '';
  const runtimePassword = cfg.database.roles.runtime.password || process.env.DB_APP_PASSWORD || '';

  if (cfg.env === 'production') {
    if (!dbaPassword || dbaPassword.includes('dev_secret') || dbaPassword.includes('local_dev') || dbaPassword.length < 16) {
      errors.push('DB_ADMIN_PASSWORD must be configured with a secure password (minimum 16 characters) in production.');
    }
    if (!migrationPassword || migrationPassword.includes('dev_secret') || migrationPassword.includes('local_dev') || migrationPassword.length < 16) {
      errors.push('DB_MIGRATION_PASSWORD must be configured with a secure password (minimum 16 characters) in production.');
    }
    if (!runtimePassword || runtimePassword.includes('dev_secret') || runtimePassword.includes('local_dev') || runtimePassword.length < 16) {
      errors.push('DB_APP_PASSWORD must be configured with a secure password (minimum 16 characters) in production.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Bootstrap runner: executed out-of-band by a cluster administrator to provision roles
 * and configure schema ownership before application migrations are applied.
 *
 * DESIGN & SECURITY CONSTRAINTS:
 * 1. Fresh Cluster Compatibility: Connects as an existing cluster admin (e.g. 'postgres'),
 *    avoiding chicken-and-egg connection failure before 'waste_dba_admin' exists.
 * 2. Secure Credential Injection: Role passwords are bound via session variables inside
 *    the bootstrap transaction; secrets are never concatenated into raw SQL or printed.
 * 3. Safe Re-execution: Repeated bootstrap runs preserve existing role passwords unless
 *    explicitly requested via rotateExistingPasswords.
 * 4. Least Privilege Assertion: Verifies that waste_migration_user and waste_app_user
 *    lack superuser and bypassrls privileges.
 */
export async function runBootstrap(options: BootstrapOptions = {}): Promise<void> {
  const dbUrl = (config.database.url || process.env.DATABASE_URL || '').trim();
  if (dbUrl) {
    console.log('[BOOTSTRAP] Managed single-user DATABASE_URL detected; skipping tripartite cluster role creation.');
    return;
  }

  let bootstrapFile = path.resolve(__dirname, 'bootstrap.sql');
  if (!fs.existsSync(bootstrapFile)) {
    bootstrapFile = path.resolve(process.cwd(), 'src', 'db', 'bootstrap.sql');
  }
  if (!fs.existsSync(bootstrapFile)) {
    throw new Error(`Bootstrap SQL script not found at ${bootstrapFile}`);
  }

  // 1. Validate credentials if in production mode
  const credValidation = validateBootstrapCredentials();
  if (!credValidation.valid) {
    throw new Error(`[BOOTSTRAP_SECURITY_FATAL] Insecure bootstrap credentials:\n  - ${credValidation.errors.join('\n  - ')}`);
  }

  // 2. Resolve cluster administrator credentials for initial bootstrap connection
  const bootstrapUser =
    options.bootstrapUser ||
    process.env.BOOTSTRAP_ADMIN_USER ||
    process.env.DB_BOOTSTRAP_USER ||
    config.database.roles.admin.user;

  const bootstrapPassword =
    options.bootstrapPassword ||
    process.env.BOOTSTRAP_ADMIN_PASSWORD ||
    process.env.DB_BOOTSTRAP_PASSWORD ||
    config.database.roles.admin.password;

  const dbaPassword = config.database.roles.admin.password || process.env.DB_ADMIN_PASSWORD;
  const migrationPassword = config.database.roles.migration.password || process.env.DB_MIGRATION_PASSWORD;
  const runtimePassword = config.database.roles.runtime.password || process.env.DB_APP_PASSWORD;

  // 3. Ensure target database exists (connecting to default 'postgres' maintenance DB)
  try {
    const maintenanceClient = new Client({
      host: config.database.host,
      port: config.database.port,
      database: 'postgres',
      user: bootstrapUser,
      password: bootstrapPassword,
    });
    await maintenanceClient.connect();
    try {
      const { rows } = await maintenanceClient.query(
        'SELECT 1 FROM pg_database WHERE datname = $1',
        [config.database.name]
      );
      if (rows.length === 0) {
        console.log(`Database '${config.database.name}' does not exist. Creating database...`);
        await maintenanceClient.query(`CREATE DATABASE "${config.database.name}"`);
        console.log(`Database '${config.database.name}' created successfully.`);
      }
    } finally {
      await maintenanceClient.end();
    }
  } catch (err: any) {
    // If maintenance DB check cannot proceed (e.g. database already exists), proceed to target DB
    console.log(`Maintenance DB check: ${err.message}. Proceeding to target database...`);
  }

  const sql = fs.readFileSync(bootstrapFile, 'utf8');
  console.log(`Connecting to PostgreSQL database '${config.database.name}' as cluster administrator (${bootstrapUser})...`);

  // 4. Connect directly to target database using cluster administrator credentials
  const client = new Client({
    host: config.database.host,
    port: config.database.port,
    database: config.database.name,
    user: bootstrapUser,
    password: bootstrapPassword,
  });

  await client.connect();

  try {
    console.log('Executing database role bootstrap script with secure parameter binding...');

    await client.query('BEGIN');
    try {
      // Securely inject session-level parameters via bound parameters
      await client.query("SELECT set_config('app.environment', $1, true)", [config.env]);
      if (dbaPassword) {
        await client.query("SELECT set_config('app.bootstrap_dba_password', $1, true)", [dbaPassword]);
      }
      if (migrationPassword) {
        await client.query("SELECT set_config('app.bootstrap_migration_password', $1, true)", [migrationPassword]);
      }
      if (runtimePassword) {
        await client.query("SELECT set_config('app.bootstrap_app_password', $1, true)", [runtimePassword]);
      }
      if (options.rotateExistingPasswords) {
        await client.query("SELECT set_config('app.bootstrap_rotate_passwords', 'true', true)");
      }

      await client.query(sql);

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }

    // 5. Verify role attributes and privilege boundaries
    const { rows } = await client.query(`
      SELECT
        rolname,
        rolsuper,
        rolbypassrls,
        rolcreaterole,
        rolcreatedb
      FROM pg_roles
      WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user')
      ORDER BY rolname;
    `);

    // Verify least privilege properties across all application-related roles
    const appRole = rows.find((r: any) => r.rolname === 'waste_app_user');
    const migRole = rows.find((r: any) => r.rolname === 'waste_migration_user');
    const dbaRole = rows.find((r: any) => r.rolname === 'waste_dba_admin');
    if (!appRole || appRole.rolsuper || appRole.rolbypassrls || appRole.rolcreaterole || appRole.rolcreatedb) {
      throw new Error('SECURITY_VIOLATION: waste_app_user must have rolsuper=false, rolbypassrls=false, rolcreaterole=false, and rolcreatedb=false.');
    }
    if (!migRole || migRole.rolsuper || migRole.rolbypassrls || migRole.rolcreaterole || migRole.rolcreatedb) {
      throw new Error('SECURITY_VIOLATION: waste_migration_user must have rolsuper=false, rolbypassrls=false, rolcreaterole=false, and rolcreatedb=false.');
    }
    if (!dbaRole || dbaRole.rolsuper || dbaRole.rolbypassrls || dbaRole.rolcreaterole || dbaRole.rolcreatedb) {
      throw new Error('SECURITY_VIOLATION: waste_dba_admin must have rolsuper=false, rolbypassrls=false, rolcreaterole=false, and rolcreatedb=false.');
    }

    console.log('Database role provisioning verified successfully:');
    console.table(rows);
  } finally {
    await client.end();
    if (options.endPool !== false) {
      await resetPools();
    }
  }
}

if (require.main === module) {
  runBootstrap()
    .then(() => {
      console.log('Bootstrap completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Bootstrap failed:', err.message);
      process.exit(1);
    });
}
