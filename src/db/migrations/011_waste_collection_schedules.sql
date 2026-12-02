-- Migration: 011_waste_collection_schedules.sql
-- Description: Waste collection schedule data model, time-window constraints, overlap prevention, and RLS
-- Phase: 9K.24A (Waste Collection Schedule Data Model and API Design)

-- 1. Waste Collection Schedules Table
CREATE TABLE IF NOT EXISTS collection_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    locality_id UUID NOT NULL REFERENCES localities(id) ON DELETE RESTRICT,
    route_name VARCHAR(128),
    vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
    driver_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    day_of_week VARCHAR(16) NOT NULL,
    frequency VARCHAR(32) NOT NULL DEFAULT 'WEEKLY',
    waste_category VARCHAR(32) NOT NULL DEFAULT 'MIXED',
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_schedule_day_of_week CHECK (
        day_of_week IN ('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY')
    ),
    CONSTRAINT chk_schedule_frequency CHECK (
        frequency IN ('WEEKLY', 'BIWEEKLY', 'DAILY', 'MONTHLY')
    ),
    CONSTRAINT chk_schedule_waste_category CHECK (
        waste_category IN ('ORGANIC_WET', 'RECYCLABLE_DRY', 'HAZARDOUS', 'BULK', 'MIXED')
    ),
    CONSTRAINT chk_schedule_time_window CHECK (
        end_time > start_time
    ),
    CONSTRAINT chk_schedule_effective_range CHECK (
        effective_to IS NULL OR effective_to >= effective_from
    )
);

-- 2. Performance and Triage Indexes
CREATE INDEX IF NOT EXISTS idx_collection_schedules_tenant_id 
    ON collection_schedules(tenant_id);

CREATE INDEX IF NOT EXISTS idx_collection_schedules_locality 
    ON collection_schedules(tenant_id, locality_id, is_active);

CREATE INDEX IF NOT EXISTS idx_collection_schedules_day_waste 
    ON collection_schedules(tenant_id, day_of_week, waste_category);

CREATE INDEX IF NOT EXISTS idx_collection_schedules_effective 
    ON collection_schedules(tenant_id, effective_from, effective_to);

CREATE INDEX IF NOT EXISTS idx_collection_schedules_vehicle 
    ON collection_schedules(tenant_id, vehicle_id);

CREATE INDEX IF NOT EXISTS idx_collection_schedules_driver 
    ON collection_schedules(tenant_id, driver_user_id);

-- 3. Cross-Tenant Integrity Validation Trigger
CREATE OR REPLACE FUNCTION fn_enforce_schedule_tenant_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_locality_tenant_id UUID;
    v_vehicle_tenant_id UUID;
    v_driver_membership_id UUID;
BEGIN
    -- Verify locality exists and belongs to the same tenant
    SELECT tenant_id INTO v_locality_tenant_id FROM localities WHERE id = NEW.locality_id;
    IF v_locality_tenant_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_LOCALITY: Locality % does not exist.', NEW.locality_id;
    END IF;
    IF v_locality_tenant_id != NEW.tenant_id THEN
        RAISE EXCEPTION 'TENANT_MISMATCH: Locality % belongs to tenant %, not schedule tenant %.',
            NEW.locality_id, v_locality_tenant_id, NEW.tenant_id;
    END IF;

    -- Verify vehicle belongs to the same tenant if provided
    IF NEW.vehicle_id IS NOT NULL THEN
        SELECT tenant_id INTO v_vehicle_tenant_id FROM vehicles WHERE id = NEW.vehicle_id;
        IF v_vehicle_tenant_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_VEHICLE: Vehicle % does not exist.', NEW.vehicle_id;
        END IF;
        IF v_vehicle_tenant_id != NEW.tenant_id THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Vehicle % belongs to tenant %, not schedule tenant %.',
                NEW.vehicle_id, v_vehicle_tenant_id, NEW.tenant_id;
        END IF;
    END IF;

    -- Verify driver user has active membership in the same tenant if provided
    IF NEW.driver_user_id IS NOT NULL THEN
        SELECT id INTO v_driver_membership_id 
        FROM user_tenant_memberships 
        WHERE user_id = NEW.driver_user_id AND tenant_id = NEW.tenant_id AND is_active = TRUE;
        
        IF v_driver_membership_id IS NULL THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Driver user % does not have an active membership in tenant %.',
                NEW.driver_user_id, NEW.tenant_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_schedule_tenant_integrity ON collection_schedules;
CREATE TRIGGER trg_enforce_schedule_tenant_integrity
    BEFORE INSERT OR UPDATE ON collection_schedules
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_schedule_tenant_integrity();

-- 4. Overlap & Duplicate Prevention Trigger
-- Business Rule: Active schedules in the same locality on the same weekday for the SAME waste category
-- cannot have overlapping time windows during overlapping effective dates.
-- Legitimate multiple collections on the same day for DIFFERENT waste categories (e.g. wet in morning,
-- dry in afternoon or simultaneous collection) are explicitly permitted.
CREATE OR REPLACE FUNCTION fn_enforce_schedule_overlap_rules()
RETURNS TRIGGER AS $$
DECLARE
    v_conflict_id UUID;
    v_conflict_start TIME;
    v_conflict_end TIME;
BEGIN
    -- Only active schedules participate in overlap conflict checks
    IF NEW.is_active = TRUE THEN
        SELECT id, start_time, end_time 
        INTO v_conflict_id, v_conflict_start, v_conflict_end
        FROM collection_schedules
        WHERE tenant_id = NEW.tenant_id
          AND locality_id = NEW.locality_id
          AND day_of_week = NEW.day_of_week
          AND waste_category = NEW.waste_category
          AND is_active = TRUE
          AND (id != COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::UUID))
          -- Date range overlap check: (startA <= endB) AND (endA >= startB)
          AND (effective_to IS NULL OR effective_to >= NEW.effective_from)
          AND (NEW.effective_to IS NULL OR NEW.effective_to >= effective_from)
          -- Time window overlap check: (startA < endB) AND (endA > startB)
          AND (start_time < NEW.end_time AND end_time > NEW.start_time)
        LIMIT 1;

        IF v_conflict_id IS NOT NULL THEN
            RAISE EXCEPTION 'SCHEDULE_OVERLAP_CONFLICT: An active % collection schedule already exists for locality % on % between % and %.',
                NEW.waste_category, NEW.locality_id, NEW.day_of_week, v_conflict_start, v_conflict_end;
        END IF;
    END IF;

    NEW.updated_at := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_schedule_overlap_rules ON collection_schedules;
CREATE TRIGGER trg_enforce_schedule_overlap_rules
    BEFORE INSERT OR UPDATE ON collection_schedules
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_schedule_overlap_rules();

-- 5. Tenant Demo Status Inheritance Trigger
DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_schedules ON collection_schedules;
CREATE TRIGGER trg_enforce_tenant_demo_schedules
    BEFORE INSERT OR UPDATE ON collection_schedules
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

-- 6. Row-Level Security (RLS) Enablement & Enforcement
ALTER TABLE collection_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_schedules FORCE ROW LEVEL SECURITY;

-- 6.1 Restrictive Tenant Boundary Policy: MANDATORY across all roles and queries
DROP POLICY IF EXISTS tenant_isolation_schedules ON collection_schedules;
CREATE POLICY tenant_isolation_schedules ON collection_schedules
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 6.2 Permissive Read Policy:
-- - Citizens view active schedules within effective date bounds.
-- - Municipal staff view all schedules (active and inactive) across all effective ranges.
-- - Public / discovery queries (when role is null) view active schedules within effective date bounds.
DROP POLICY IF EXISTS schedule_read_policy ON collection_schedules;
CREATE POLICY schedule_read_policy ON collection_schedules
    FOR SELECT
    USING (
        (NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN'))
        OR
        (is_active = TRUE 
         AND effective_from <= CURRENT_DATE 
         AND (effective_to IS NULL OR effective_to >= CURRENT_DATE))
    );

-- 6.3 Permissive Insert Policy:
-- Only municipal staff can create new collection schedules.
DROP POLICY IF EXISTS schedule_insert_policy ON collection_schedules;
CREATE POLICY schedule_insert_policy ON collection_schedules
    FOR INSERT
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN')
    );

-- 6.4 Permissive Update Policy:
-- Only municipal staff can update existing collection schedules.
DROP POLICY IF EXISTS schedule_update_policy ON collection_schedules;
CREATE POLICY schedule_update_policy ON collection_schedules
    FOR UPDATE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN')
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'OFFICER', 'SUPER_ADMIN')
    );

-- 6.5 Permissive Delete Policy:
-- Only senior administrators can delete schedules; staff typically soft-deactivate.
DROP POLICY IF EXISTS schedule_delete_policy ON collection_schedules;
CREATE POLICY schedule_delete_policy ON collection_schedules
    FOR DELETE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

-- 7. Grant Least-Privilege DML to waste_app_user
GRANT SELECT, INSERT, UPDATE, DELETE ON collection_schedules TO waste_app_user;
