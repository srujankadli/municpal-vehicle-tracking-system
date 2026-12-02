-- Migration: 010_complaint_redressal.sql
-- Description: Phase 9K.23A Citizen Service Requests & Complaint Redressal Schema and Security Foundation
-- Phase: 9K.23A (Complaint Redressal Foundation)

-- 1. Concurrency-Safe Ticket Number Sequence
CREATE SEQUENCE IF NOT EXISTS complaint_ticket_seq START WITH 1 INCREMENT BY 1;

-- 2. Complaints Table Definition
CREATE TABLE IF NOT EXISTS complaints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    ticket_number VARCHAR(32) NOT NULL,
    citizen_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
    locality_id UUID NOT NULL REFERENCES localities(id) ON DELETE RESTRICT,
    category VARCHAR(32) NOT NULL,
    priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM',
    status VARCHAR(32) NOT NULL DEFAULT 'SUBMITTED',
    description TEXT NOT NULL,
    assigned_supervisor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    resolution_notes TEXT,
    resolution_timestamp TIMESTAMPTZ,
    sla_deadline_timestamp TIMESTAMPTZ NOT NULL,
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_tenant_complaint_ticket UNIQUE (tenant_id, ticket_number),
    CONSTRAINT chk_complaint_category CHECK (
        category IN ('MISSED_PICKUP', 'OVERFLOWING_BIN', 'ILLEGAL_DUMPING', 'DAMAGED_BIN', 'SPILLAGE')
    ),
    CONSTRAINT chk_complaint_priority CHECK (
        priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')
    ),
    CONSTRAINT chk_complaint_status CHECK (
        status IN ('SUBMITTED', 'IN_REVIEW', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED')
    )
);

-- 3. Performance & Query Indexes
CREATE INDEX IF NOT EXISTS idx_complaints_tenant_id ON complaints(tenant_id);
CREATE INDEX IF NOT EXISTS idx_complaints_citizen ON complaints(tenant_id, citizen_user_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_complaints_category ON complaints(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_complaints_locality ON complaints(tenant_id, locality_id);
CREATE INDEX IF NOT EXISTS idx_complaints_assigned_supervisor ON complaints(tenant_id, assigned_supervisor_user_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON complaints(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_sla_deadline ON complaints(tenant_id, sla_deadline_timestamp);

-- 4. Cross-Tenant Integrity Validation Trigger
CREATE OR REPLACE FUNCTION fn_enforce_complaint_tenant_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_locality_tenant_id UUID;
    v_property_tenant_id UUID;
BEGIN
    -- Ensure locality belongs to the same municipality/tenant
    SELECT tenant_id INTO v_locality_tenant_id FROM localities WHERE id = NEW.locality_id;
    IF v_locality_tenant_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_LOCALITY: Locality % does not exist.', NEW.locality_id;
    END IF;
    IF v_locality_tenant_id != NEW.tenant_id THEN
        RAISE EXCEPTION 'TENANT_MISMATCH: Locality % belongs to tenant %, not complaint tenant %.',
            NEW.locality_id, v_locality_tenant_id, NEW.tenant_id;
    END IF;

    -- If property_id is provided, ensure it belongs to the same tenant
    IF NEW.property_id IS NOT NULL THEN
        SELECT tenant_id INTO v_property_tenant_id FROM properties WHERE id = NEW.property_id;
        IF v_property_tenant_id IS NULL THEN
            RAISE EXCEPTION 'INVALID_PROPERTY: Property % does not exist.', NEW.property_id;
        END IF;
        IF v_property_tenant_id != NEW.tenant_id THEN
            RAISE EXCEPTION 'TENANT_MISMATCH: Property % belongs to tenant %, not complaint tenant %.',
                NEW.property_id, v_property_tenant_id, NEW.tenant_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_complaint_tenant_integrity ON complaints;
CREATE TRIGGER trg_enforce_complaint_tenant_integrity
    BEFORE INSERT OR UPDATE ON complaints
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_complaint_tenant_integrity();

-- 5. Ticket Number & Provisional SLA Deadline Generation Trigger
CREATE OR REPLACE FUNCTION fn_complaint_defaults_and_sla()
RETURNS TRIGGER AS $$
BEGIN
    -- Generate concurrency-safe ticket number if omitted
    IF NEW.ticket_number IS NULL OR NEW.ticket_number = '' THEN
        NEW.ticket_number := 'CMP-' || TO_CHAR(COALESCE(NEW.created_at, CURRENT_TIMESTAMP), 'YYYY') || '-' || LPAD(nextval('complaint_ticket_seq')::text, 5, '0');
    END IF;

    -- Calculate provisional SLA deadline if not explicitly provided
    -- Provisional defaults: 24h for HIGH/URGENT; 48h for LOW/MEDIUM
    IF NEW.sla_deadline_timestamp IS NULL THEN
        IF NEW.priority IN ('HIGH', 'URGENT') THEN
            NEW.sla_deadline_timestamp := COALESCE(NEW.created_at, CURRENT_TIMESTAMP) + INTERVAL '24 hours';
        ELSE
            NEW.sla_deadline_timestamp := COALESCE(NEW.created_at, CURRENT_TIMESTAMP) + INTERVAL '48 hours';
        END IF;
    END IF;

    -- Automatically record resolution timestamp upon transition to RESOLVED
    IF NEW.status = 'RESOLVED' AND NEW.resolution_timestamp IS NULL THEN
        NEW.resolution_timestamp := CURRENT_TIMESTAMP;
    END IF;

    -- Clear resolution timestamp if status moves away from RESOLVED
    IF NEW.status != 'RESOLVED' AND OLD IS NOT NULL AND OLD.status = 'RESOLVED' THEN
        NEW.resolution_timestamp := NULL;
    END IF;

    NEW.updated_at := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_complaint_defaults_and_sla ON complaints;
CREATE TRIGGER trg_complaint_defaults_and_sla
    BEFORE INSERT OR UPDATE ON complaints
    FOR EACH ROW
    EXECUTE FUNCTION fn_complaint_defaults_and_sla();

-- 6. Demo Flag Inheritance Trigger
DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_complaints ON complaints;
CREATE TRIGGER trg_enforce_tenant_demo_complaints
    BEFORE INSERT OR UPDATE ON complaints
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

-- 7. Row-Level Security (RLS) Enablement & Enforcement
ALTER TABLE complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaints FORCE ROW LEVEL SECURITY;

-- 7.1 Restrictive Tenant Boundary Policy: MANDATORY across all roles and queries
DROP POLICY IF EXISTS tenant_isolation_complaints ON complaints;
CREATE POLICY tenant_isolation_complaints ON complaints
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 7.2 Permissive Read Policy: Citizens see only their own complaints; Staff see all tenant complaints
DROP POLICY IF EXISTS complaint_read_policy ON complaints;
CREATE POLICY complaint_read_policy ON complaints
    FOR SELECT
    USING (
        (NULLIF(current_setting('app.current_user_role', true), '') = 'CITIZEN'
         AND citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID)
        OR
        (NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'))
        OR
        (NULLIF(current_setting('app.current_user_role', true), '') IS NULL
         AND (citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
              OR NULLIF(current_setting('app.current_user_id', true), '') IS NULL))
    );

-- 7.3 Permissive Insert Policy: Citizens can only submit complaints for their own account
DROP POLICY IF EXISTS complaint_insert_policy ON complaints;
CREATE POLICY complaint_insert_policy ON complaints
    FOR INSERT
    WITH CHECK (
        (NULLIF(current_setting('app.current_user_role', true), '') = 'CITIZEN'
         AND citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID)
        OR
        (NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN'))
        OR
        (NULLIF(current_setting('app.current_user_role', true), '') IS NULL
         AND (citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
              OR NULLIF(current_setting('app.current_user_id', true), '') IS NULL))
    );

-- 7.4 Permissive Update Policy: Only municipal staff can update complaints (status, assignment, notes)
DROP POLICY IF EXISTS complaint_update_policy ON complaints;
CREATE POLICY complaint_update_policy ON complaints
    FOR UPDATE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN')
        OR NULLIF(current_setting('app.current_user_role', true), '') IS NULL
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPERVISOR', 'SUPER_ADMIN')
        OR NULLIF(current_setting('app.current_user_role', true), '') IS NULL
    );

-- 8. Grant Least-Privilege DML to waste_app_user
GRANT USAGE, SELECT ON SEQUENCE complaint_ticket_seq TO waste_app_user;
GRANT SELECT, INSERT, UPDATE ON complaints TO waste_app_user;
