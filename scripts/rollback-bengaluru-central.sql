-- ==============================================================================
-- ROLLBACK SCRIPT FOR MIGRATION 014 (scripts/rollback-bengaluru-central.sql)
-- Target Municipality: Bengaluru Central City Corporation Reference Data
-- Phase: 3 Emergency Recovery Protocol
-- Role: waste_migration_user / cluster administrator
-- ==============================================================================

BEGIN;

-- 0. Concurrency lock: Acquire transaction-level advisory lock matching MIGRATION_ADVISORY_LOCK_ID (987654321).
-- This serializes with any concurrent runMigrations() processes and automatically releases upon COMMIT/ROLLBACK.
SELECT pg_advisory_xact_lock(987654321);

-- 1. Pre-check: Verify that no external tables or foreign keys depend on reference tables.
-- If downstream operational tables reference ref_ward_boundaries or ref_municipal_corporations,
-- abort rollback immediately to protect downstream application integrity.
DO $$
DECLARE
    dependent_count INT;
BEGIN
    SELECT COUNT(*) INTO dependent_count
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
    WHERE ccu.table_name IN ('ref_ward_boundaries', 'ref_municipal_corporations', 'ref_import_batches')
      AND tc.table_name NOT IN ('ref_ward_boundaries', 'ref_municipal_corporations', 'ref_import_batches')
      AND tc.constraint_type = 'FOREIGN KEY';

    IF dependent_count > 0 THEN
        RAISE EXCEPTION 'Rollback blocked: % external foreign key constraint(s) depend on municipal reference tables. Manually decouple foreign keys before rolling back.', dependent_count;
    END IF;
END $$;

-- 2. Drop reference tables in reverse dependency order using RESTRICT.
-- RESTRICT guarantees that if unexpected dependent objects exist, PostgreSQL raises an error
-- rather than silently dropping dependent views or tables.
DROP TABLE IF EXISTS ref_ward_boundaries RESTRICT;
DROP TABLE IF EXISTS ref_municipal_corporations RESTRICT;
DROP TABLE IF EXISTS ref_import_batches RESTRICT;

-- 3. Narrowly delete ONLY the migration 014 record from migration history.
-- Under no circumstances is schema_migrations truncated or broadly cleaned.
-- Migrations 001 through 013 remain completely untouched.
DELETE FROM schema_migrations WHERE name = '014_municipal_reference_boundaries.sql';

COMMIT;
