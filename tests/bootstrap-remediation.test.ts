import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { runBootstrap, validateBootstrapCredentials } from '../src/db/bootstrap';
import { config } from '../src/config';
import { startPostgresTestServer, stopPostgresTestServer } from './helpers/postgres-test-server';

describe('Phase 9K: Database Bootstrap Remediation Tests', () => {
  describe('1. Production Credential Validation Rules', () => {
    it('approves valid, strong production credentials (>= 16 chars, non-default)', () => {
      const customConfig = {
        ...config,
        env: 'production' as const,
        database: {
          ...config.database,
          roles: {
            admin: { user: 'waste_dba_admin', password: 'SuperSecureDbaPassword2026!#$' },
            migration: { user: 'waste_migration_user', password: 'SuperSecureMigrationPassword2026!#$' },
            runtime: { user: 'waste_app_user', password: 'SuperSecureAppPassword2026!#$' },
          },
        },
      };

      const result = validateBootstrapCredentials(customConfig as any);
      assert.equal(result.valid, true);
      assert.equal(result.errors.length, 0);
    });

    it('rejects passwords containing dev_secret or local_dev in production', () => {
      const customConfig = {
        ...config,
        env: 'production' as const,
        database: {
          ...config.database,
          roles: {
            admin: { user: 'waste_dba_admin', password: 'dba_local_dev_secret_only' },
            migration: { user: 'waste_migration_user', password: 'migration_local_dev_secret_only' },
            runtime: { user: 'waste_app_user', password: 'app_local_dev_secret_only' },
          },
        },
      };

      const result = validateBootstrapCredentials(customConfig as any);
      assert.equal(result.valid, false);
      assert.equal(result.errors.length, 3);
      assert.ok(result.errors[0].includes('DB_ADMIN_PASSWORD'));
      assert.ok(result.errors[1].includes('DB_MIGRATION_PASSWORD'));
      assert.ok(result.errors[2].includes('DB_APP_PASSWORD'));
    });

    it('rejects short passwords (< 16 chars) in production', () => {
      const customConfig = {
        ...config,
        env: 'production' as const,
        database: {
          ...config.database,
          roles: {
            admin: { user: 'waste_dba_admin', password: 'ShortAdminPwd1!' },
            migration: { user: 'waste_migration_user', password: 'ShortMigrPwd1!' },
            runtime: { user: 'waste_app_user', password: 'ShortAppPwd1!' },
          },
        },
      };

      const result = validateBootstrapCredentials(customConfig as any);
      assert.equal(result.valid, false);
      assert.equal(result.errors.length, 3);
    });

    it('permits default credentials in development and test environments', () => {
      const devConfig = {
        ...config,
        env: 'development' as const,
      };

      const result = validateBootstrapCredentials(devConfig as any);
      assert.equal(result.valid, true);
      assert.equal(result.errors.length, 0);
    });
  });

  describe('2. Fresh Cluster Bootstrap Execution on Disposable Database', () => {
    let testPort: number;

    before(async () => {
      const server = await startPostgresTestServer(5438);
      testPort = server.port;
    });

    after(async () => {
      await stopPostgresTestServer();
    });

    it('successfully connects as cluster administrator (postgres) and provisions tripartite roles', async () => {
      // Connect as initial cluster administrator 'postgres'
      await runBootstrap({
        bootstrapUser: 'postgres',
        bootstrapPassword: 'password',
        endPool: false,
      });

      // Verify roles directly via an independent client
      const verifyClient = new Client({
        host: '127.0.0.1',
        port: testPort,
        database: config.database.name,
        user: 'postgres',
        password: 'password',
      });
      await verifyClient.connect();

      try {
        const { rows } = await verifyClient.query(`
          SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin
          FROM pg_roles
          WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user')
          ORDER BY rolname;
        `);

        assert.equal(rows.length, 3, 'All three tripartite roles must be present in pg_roles');

        const dbaRole = rows.find((r) => r.rolname === 'waste_dba_admin');
        const migRole = rows.find((r) => r.rolname === 'waste_migration_user');
        const appRole = rows.find((r) => r.rolname === 'waste_app_user');

        // Verify DBA role has least-privilege boundary (no superuser, no bypassrls, no createdb, no createrole)
        assert.ok(dbaRole, 'waste_dba_admin must exist');
        assert.equal(dbaRole.rolsuper, false, 'waste_dba_admin must NOT be superuser');
        assert.equal(dbaRole.rolbypassrls, false, 'waste_dba_admin must NOT bypass RLS');
        assert.equal(dbaRole.rolcreatedb, false, 'waste_dba_admin must NOT have createdb');
        assert.equal(dbaRole.rolcreaterole, false, 'waste_dba_admin must NOT have createrole');
        assert.equal(dbaRole.rolcanlogin, true);

        // Verify Schema Migration Role has least privilege (no superuser, no bypassrls, no createdb, no createrole)
        assert.ok(migRole, 'waste_migration_user must exist');
        assert.equal(migRole.rolsuper, false, 'waste_migration_user must NOT be superuser');
        assert.equal(migRole.rolbypassrls, false, 'waste_migration_user must NOT bypass RLS');
        assert.equal(migRole.rolcreatedb, false);
        assert.equal(migRole.rolcreaterole, false);
        assert.equal(migRole.rolcanlogin, true);

        // Verify Runtime Application Role has least privilege (no superuser, no bypassrls, no createdb, no createrole)
        assert.ok(appRole, 'waste_app_user must exist');
        assert.equal(appRole.rolsuper, false, 'waste_app_user must NOT be superuser');
        assert.equal(appRole.rolbypassrls, false, 'waste_app_user must NOT bypass RLS');
        assert.equal(appRole.rolcreatedb, false);
        assert.equal(appRole.rolcreaterole, false);
        assert.equal(appRole.rolcanlogin, true);
      } finally {
        await verifyClient.end();
      }
    });

    it('safely tolerates repeated bootstrap execution without errors or privilege loss (idempotency)', async () => {
      // Repeat bootstrap execution without rotateExistingPasswords
      await assert.doesNotReject(async () => {
        await runBootstrap({
          bootstrapUser: 'postgres',
          bootstrapPassword: 'password',
          rotateExistingPasswords: false,
          endPool: false,
        });
      }, 'Repeated bootstrap execution must not throw');

      // Verify all roles still retain least-privilege flags
      const verifyClient = new Client({
        host: '127.0.0.1',
        port: testPort,
        database: config.database.name,
        user: 'postgres',
        password: 'password',
      });
      await verifyClient.connect();

      try {
        const { rows } = await verifyClient.query(`
          SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
          FROM pg_roles
          WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user');
        `);
        for (const role of rows) {
          assert.equal(role.rolsuper, false, `${role.rolname} must not be superuser`);
          assert.equal(role.rolbypassrls, false, `${role.rolname} must not bypass RLS`);
          assert.equal(role.rolcreatedb, false, `${role.rolname} must not have createdb`);
          assert.equal(role.rolcreaterole, false, `${role.rolname} must not have createrole`);
        }
      } finally {
        await verifyClient.end();
      }
    });

    it('allows intentional password rotation when rotateExistingPasswords is set', async () => {
      await assert.doesNotReject(async () => {
        await runBootstrap({
          bootstrapUser: 'postgres',
          bootstrapPassword: 'password',
          rotateExistingPasswords: true,
          endPool: false,
        });
      }, 'Intentional password rotation during bootstrap must succeed');
    });

    it('fails fast when run in production mode with insecure development passwords', async () => {
      const origEnv = config.env;
      try {
        (config as any).env = 'production';

        await assert.rejects(
          async () => {
            await runBootstrap({
              bootstrapUser: 'postgres',
              bootstrapPassword: 'password',
              endPool: false,
            });
          },
          /BOOTSTRAP_SECURITY_FATAL/,
          'Must reject insecure credentials in production mode'
        );
      } finally {
        (config as any).env = origEnv;
      }
    });

    it('enforces that runtime role waste_app_user cannot create roles, databases, or disable RLS', async () => {
      const appClient = new Client({
        host: '127.0.0.1',
        port: testPort,
        database: config.database.name,
        user: config.database.roles.runtime.user,
        password: config.database.roles.runtime.password,
      });
      await appClient.connect();

      try {
        // Attempt to create role
        await assert.rejects(
          async () => {
            await appClient.query('CREATE ROLE rogue_role WITH LOGIN PASSWORD \'secret\'');
          },
          (err: any) => err.code === '42501',
          'waste_app_user must be blocked from creating roles'
        );

        // Attempt to create database
        await assert.rejects(
          async () => {
            await appClient.query('CREATE DATABASE rogue_db');
          },
          (err: any) => err.code === '42501',
          'waste_app_user must be blocked from creating databases'
        );

        // Attempt to disable RLS
        await assert.rejects(
          async () => {
            await appClient.query('ALTER TABLE properties DISABLE ROW LEVEL SECURITY');
          },
          (err: any) => err.code === '42501',
          'waste_app_user must be blocked from disabling RLS'
        );
      } finally {
        await appClient.end();
      }
    });

    it('enforces that migration role waste_migration_user cannot create roles or databases', async () => {
      const migClient = new Client({
        host: '127.0.0.1',
        port: testPort,
        database: config.database.name,
        user: config.database.roles.migration.user,
        password: config.database.roles.migration.password,
      });
      await migClient.connect();

      try {
        // Attempt to create role
        await assert.rejects(
          async () => {
            await migClient.query('CREATE ROLE rogue_mig_role');
          },
          (err: any) => err.code === '42501',
          'waste_migration_user must be blocked from creating roles'
        );

        // Attempt to create database
        await assert.rejects(
          async () => {
            await migClient.query('CREATE DATABASE rogue_mig_db');
          },
          (err: any) => err.code === '42501',
          'waste_migration_user must be blocked from creating databases'
        );

        // Verify it CAN perform DDL in public schema (it owns the schema)
        await assert.doesNotReject(async () => {
          await migClient.query('CREATE TABLE _test_migration_ddl (id SERIAL PRIMARY KEY, val TEXT)');
          await migClient.query('DROP TABLE _test_migration_ddl');
        }, 'waste_migration_user must be able to perform DDL in public schema');
      } finally {
        await migClient.end();
      }
    });

    it('enforces that waste_dba_admin cannot create roles or databases without superuser', async () => {
      const dbaClient = new Client({
        host: '127.0.0.1',
        port: testPort,
        database: config.database.name,
        user: config.database.roles.admin.user,
        password: config.database.roles.admin.password,
      });
      await dbaClient.connect();

      try {
        // Attempt to create role
        await assert.rejects(
          async () => {
            await dbaClient.query('CREATE ROLE rogue_dba_role');
          },
          (err: any) => err.code === '42501',
          'waste_dba_admin must be blocked from creating roles'
        );

        // Attempt to create database
        await assert.rejects(
          async () => {
            await dbaClient.query('CREATE DATABASE rogue_dba_db');
          },
          (err: any) => err.code === '42501',
          'waste_dba_admin must be blocked from creating databases'
        );
      } finally {
        await dbaClient.end();
      }
    });
  });
});
