-- Migration: 012_driver_stop_logging.sql
-- Description: Driver collection stop logging, route adherence outcomes, and supervisor review
-- Phase: 9K.24C (Driver Collection Stop Logging & Route Adherence Monitoring)

-- 1. Collection Stop Logs Table
CREATE TABLE IF NOT EXISTS collection_stop_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    locality_id UUID NOT NULL REFERENCES localities(id) ON DELETE RESTRICT,
    shift_id UUID REFERENCES vehicle_shifts(id) ON DELETE SET NULL,
    schedule_id UUID REFERENCES collection_schedules(id) ON DELETE SET NULL,
    vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
    driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    service_date DATE NOT NULL DEFAULT CURRENT_DATE,
    collection_outcome VARCHAR(32) NOT NULL,
    waste_category VARCHAR(32) NOT NULL DEFAULT 'MIXED',
    exception_reason VARCHAR(64),
    notes VARCHAR(500),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    supervisor_reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    supervisor_reviewed_at TIMESTAMPTZ,
    supervisor_notes VARCHAR(500),
    supervisor_override_outcome VARCHAR(32),
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_stop_outcome CHECK (
        collection_outcome IN ('COLLECTED', 'PARTIALLY_COLLECTED', 'INACCESSIBLE', 'NOT_COLLECTED', 'SKIPPED')
    ),
    CONSTRAINT chk_stop_waste_category CHECK (
        waste_category IN ('ORGANIC_WET', 'RECYCLABLE_DRY', 'HAZARDOUS', 'BULK', 'MIXED')
    ),
    CONSTRAINT chk_supervisor_override CHECK (
        supervisor_override_outcome IS NULL OR 
        supervisor_override_outcome IN ('COLLECTED', 'PARTIALLY_COLLECTED', 'INACCESSIBLE', 'NOT_COLLECTED', 'SKIPPED')
    ),
    CONSTRAINT uq_stop_log_property_date_stream UNIQUE (tenant_id, property_id, service_date, waste_category)
);

-- 2. Indexes for Query Performance and Operational Review
CREATE INDEX IF NOT EXISTS idx_stop_logs_tenant_date 
    ON collection_stop_logs(tenant_id, service_date);

CREATE INDEX IF NOT EXISTS idx_stop_logs_driver 
    ON collection_stop_logs(tenant_id, driver_user_id, service_date);

CREATE INDEX IF NOT EXISTS idx_stop_logs_locality 
    ON collection_stop_logs(tenant_id, locality_id, service_date);

CREATE INDEX IF NOT EXISTS idx_stop_logs_property 
    ON collection_stop_logs(tenant_id, property_id, service_date);

CREATE INDEX IF NOT EXISTS idx_stop_logs_outcome 
    ON collection_stop_logs(tenant_id, collection_outcome);

CREATE INDEX IF NOT EXISTS idx_stop_logs_schedule 
    ON collection_stop_logs(tenant_id, schedule_id);

-- 3. Cross-Tenant Integrity Validation Trigger
CREATE OR REPLACE FUNCTION fn_enforce_stop_log_tenant_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_prop_tenant_id UUID;
    v_prop_locality_id UUID;
    v_driver_membership_id UUID;
    v_shift_tenant_id UUID;
    v_schedule_tenant_id UUID;
    v_vehicle_tenant_id UUID;
BEGIN
    -- Verify property exists and belongs to the same tenant
    SELECT tenant_id, locality_id INTO v_prop_tenant_id, v_prop_locality_id 
    FROM properties WHERE id = NEW.property_id;

    IF v_prop_tenant_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_PROPERTY: Property % does not exist.', NEW.property_id;
    END IF;
    IF v_prop_tenant_id != NEW.tenant_id THEN
        RAISE EXCEPTION 'TENANT_MISMATCH: Property % belongs to tenant %, not stop log tenant %.',
            NEW.property_id, v_prop_tenant_id, NEW.tenant_id;
    END IF;

    -- Ensure locality_id matches property's actual locality
    IF NEW.locality_id != v_prop_locality_id THEN
        RAISE EXCEPTION 'LOCALITY_MISMATCH: Locality % does not match property locality %.',
            NEW.locality_id, v_prop_locality_id;
    END IF;

    -- Verify driver has an active membership in the same tenant
    SELECT id INTO v_driver_membership_id 
    FROM user_tenant_memberships 
    WHERE user_id = NEW.driver_user_id AND tenant_id = NEW.tenant_id AND is_active = TRUE;

    IF v_driver_membership_id IS NULL THEN
        RAISE EXCEPTION 'TENANT_MISMATCH: Driver user % does not have an active membership in tenant %.',
            NEW.driver_user_id, NEW.tenant_id;
    END IF;

    -- Verify shift belongs to the same tenant if provided
    IF NEW.shift_id IS NOT NULL THEN
        SELECT tenant_id INTO v_shift_tenant_id FROM vehicle_shifts WHERE id = NEW.shift_id;
        IF v_shift_tenant_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_SHIFT: Shift % does not exist.', NEW.shift_id;
        END IF;
        IF v_shift_tenant_id != NEW.tenant_id THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Shift % belongs to tenant %, not stop log tenant %.',
                NEW.shift_id, v_shift_tenant_id, NEW.tenant_id;
        END IF;
    END IF;

    -- Verify schedule belongs to the same tenant if provided
    IF NEW.schedule_id IS NOT NULL THEN
        SELECT tenant_id INTO v_schedule_tenant_id FROM collection_schedules WHERE id = NEW.schedule_id;
        IF v_schedule_tenant_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_SCHEDULE: Schedule % does not exist.', NEW.schedule_id;
        END IF;
        IF v_schedule_tenant_id != NEW.tenant_id THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Schedule % belongs to tenant %, not stop log tenant %.',
                NEW.schedule_id, v_schedule_tenant_id, NEW.tenant_id;
        END IF;
    END IF;

    -- Verify vehicle belongs to the same tenant if provided
    IF NEW.vehicle_id IS NOT NULL THEN
        SELECT tenant_id INTO v_vehicle_tenant_id FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_vehicle_tenant_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_VEHICLE: Vehicle % does not exist.', NEW.vehicle_id;
        END IF;
        IF v_vehicle_tenant_id != NEW.tenant_id THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Vehicle % belongs to tenant %, not stop log tenant %.',
                NEW.vehicle_id, v_vehicle_tenant_id, NEW.tenant_id;
        END IF;
    END IF;

    -- Ensure updated_at timestamp is fresh
    NEW.updated_at := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_stop_log_tenant_integrity ON collection_stop_logs;
CREATE TRIGGER trg_enforce_stop_log_tenant_integrity
    BEFORE INSERT OR UPDATE ON collection_stop_logs
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_stop_log_tenant_integrity();

-- 4. Tenant Demo Status Inheritance Trigger
DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_stop_logs ON collection_stop_logs;
CREATE TRIGGER trg_enforce_tenant_demo_stop_logs
    BEFORE INSERT OR UPDATE ON collection_stop_logs
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

-- 5. Row-Level Security (RLS) Enablement & Enforcement
ALTER TABLE collection_stop_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_stop_logs FORCE ROW LEVEL SECURITY;

-- 5.1 Restrictive Tenant Boundary Policy: MANDATORY across all roles and queries
DROP POLICY IF EXISTS tenant_isolation_stop_logs ON collection_stop_logs;
CREATE POLICY tenant_isolation_stop_logs ON collection_stop_logs
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 5.2 Permissive Read Policy:
-- - Municipal staff can view all stop logs in their tenant.
-- - Drivers can view their own logged stops.
-- - Citizens can view stop outcomes recorded for properties they own.
DROP POLICY IF EXISTS stop_log_read_policy ON collection_stop_logs;
CREATE POLICY stop_log_read_policy ON collection_stop_logs
    FOR SELECT
    USING (
        (NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN'))
        OR
        (driver_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID)
        OR
        (EXISTS (
            SELECT 1 FROM properties p 
            WHERE p.id = collection_stop_logs.property_id 
              AND p.citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        ))
    );

-- 5.3 Permissive Insert Policy:
-- Drivers and collection staff can insert stop logs where driver_user_id matches their authenticated user ID.
-- Staff/admins can also log if acting on behalf of field operations.
DROP POLICY IF EXISTS stop_log_insert_policy ON collection_stop_logs;
CREATE POLICY stop_log_insert_policy ON collection_stop_logs
    FOR INSERT
    WITH CHECK (
        (
            NULLIF(current_setting('app.current_user_role', true), '') IN ('COLLECTION_STAFF', 'DRIVER')
            AND driver_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
        OR
        (NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'))
    );

-- 5.4 Permissive Update Policy:
-- Stop logs are immutable to drivers once submitted.
-- Only municipal supervisors and administrators can update records (e.g. for review, audit, and override).
DROP POLICY IF EXISTS stop_log_update_policy ON collection_stop_logs;
CREATE POLICY stop_log_update_policy ON collection_stop_logs
    FOR UPDATE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN')
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN')
    );

-- 5.5 Permissive Delete Policy:
-- Hard deletion is restricted strictly to senior administrators; normal workflows preserve historical logs.
DROP POLICY IF EXISTS stop_log_delete_policy ON collection_stop_logs;
CREATE POLICY stop_log_delete_policy ON collection_stop_logs
    FOR DELETE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

-- 6. Grant Least-Privilege DML to waste_app_user
GRANT SELECT, INSERT, UPDATE, DELETE ON collection_stop_logs TO waste_app_user;
