-- ==============================================================================
-- DATABASE BOOTSTRAP SCRIPT (OUT-OF-BAND CLUSTER ADMINISTRATOR EXECUTION)
-- ==============================================================================
-- File: src/db/bootstrap.sql
-- Role: Must be executed by cluster administrator (e.g. postgres or cloud DBA)
-- Purpose: Safely provisions isolated database roles and schema ownership BEFORE
--          ordinary application migrations are executed.
--
-- PRIVILEGE MODEL:
-- 1. waste_dba_admin: Out-of-band administration role for database setup.
-- 2. waste_migration_user: Dedicated schema owner (NOSUPERUSER, NOBYPASSRLS).
--    Owns the application schema and tables; executes DDL migrations.
-- 3. waste_app_user: Unprivileged runtime application role (NOSUPERUSER, NOBYPASSRLS).
--    Restricted to DML operations on tenant tables and strictly constrained by RLS.
-- ==============================================================================

-- 1. Create Dedicated Roles with Safe, Idempotent Checks
DO $$
DECLARE
    v_dba_pwd TEXT;
    v_mig_pwd TEXT;
    v_app_pwd TEXT;
    v_is_prod BOOLEAN;
    v_rotate BOOLEAN;
BEGIN
    v_dba_pwd := NULLIF(current_setting('app.bootstrap_dba_password', true), '');
    v_mig_pwd := NULLIF(current_setting('app.bootstrap_migration_password', true), '');
    v_app_pwd := NULLIF(current_setting('app.bootstrap_app_password', true), '');
    v_is_prod := (current_setting('app.environment', true) = 'production');
    v_rotate := (current_setting('app.bootstrap_rotate_passwords', true) = 'true');

    -- Production guard: Reject missing or insecure passwords
    IF v_is_prod THEN
        IF v_dba_pwd IS NULL OR v_mig_pwd IS NULL OR v_app_pwd IS NULL THEN
            RAISE EXCEPTION 'BOOTSTRAP_SECURITY_FATAL: Explicit role passwords must be supplied via session settings in production.';
        END IF;
    ELSE
        -- Development fallback only for local non-production standalone execution
        v_dba_pwd := COALESCE(v_dba_pwd, 'dba_local_dev_secret_only');
        v_mig_pwd := COALESCE(v_mig_pwd, 'migration_local_dev_secret_only');
        v_app_pwd := COALESCE(v_app_pwd, 'app_local_dev_secret_only');
    END IF;

    -- 1.1 Out-of-band DBA Administrator (Least Privilege: NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE, NOREPLICATION)
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'waste_dba_admin') THEN
        EXECUTE format(
            'CREATE ROLE waste_dba_admin WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
            v_dba_pwd
        );
    ELSE
        ALTER ROLE waste_dba_admin WITH NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
        IF v_rotate THEN
            EXECUTE format('ALTER ROLE waste_dba_admin WITH PASSWORD %L', v_dba_pwd);
        END IF;
    END IF;

    -- 1.2 Migration Role: Non-superuser, No BypassRLS, Owns schema/tables for DDL
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'waste_migration_user') THEN
        EXECUTE format(
            'CREATE ROLE waste_migration_user WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
            v_mig_pwd
        );
    ELSE
        ALTER ROLE waste_migration_user WITH NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
        IF v_rotate THEN
            EXECUTE format('ALTER ROLE waste_migration_user WITH PASSWORD %L', v_mig_pwd);
        END IF;
    END IF;

    -- 1.3 Runtime Role: Non-superuser, No BypassRLS, DML only, constrained by RLS
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'waste_app_user') THEN
        EXECUTE format(
            'CREATE ROLE waste_app_user WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
            v_app_pwd
        );
    ELSE
        ALTER ROLE waste_app_user WITH NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
        IF v_rotate THEN
            EXECUTE format('ALTER ROLE waste_app_user WITH PASSWORD %L', v_app_pwd);
        END IF;
    END IF;
END
$$;

-- 2. Required Core Extensions (Executed as cluster administrator)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 3. Schema Ownership and Permissions Setup
-- Assign schema public ownership or table creation rights to waste_migration_user
GRANT ALL ON SCHEMA public TO waste_migration_user;
ALTER SCHEMA public OWNER TO waste_migration_user;

-- Revoke default public schema creation permissions from untrusted users
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 4. Database Connection Grants
-- Execute dynamic grant for current database context
DO $$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO waste_dba_admin, waste_migration_user, waste_app_user', current_database());
END
$$;

-- Allow waste_dba_admin to act within the waste_migration_user role for out-of-band schema diagnostics
GRANT waste_migration_user TO waste_dba_admin;

-- 4. Verification Assertion Query
-- Output role attributes to verify privilege boundaries
SELECT
    rolname,
    rolsuper,
    rolinherit,
    rolcreaterole,
    rolcreatedb,
    rolcanlogin,
    rolbypassrls
FROM pg_roles
WHERE rolname IN ('waste_dba_admin', 'waste_migration_user', 'waste_app_user')
ORDER BY rolname;
