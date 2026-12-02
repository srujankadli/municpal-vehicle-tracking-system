-- Migration: 015_household_compliance.sql
-- Description: Gate 3D.2A - Household Identity, Field Segregation Inspections, and Violation Evidence
-- Phase: 3D.2A (Field Compliance and Evidence Foundation)
-- Role: waste_migration_user (Schema Owner)
-- Target Encoding: UTF-8

-- 1. Households Table (Living / Waste Generation Units within Properties)
CREATE TABLE IF NOT EXISTS households (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    property_id UUID NOT NULL,
    unit_number VARCHAR(32) NOT NULL DEFAULT 'MAIN',
    household_identifier VARCHAR(64) NOT NULL,
    qr_code_hash VARCHAR(128),
    occupancy_type VARCHAR(32) NOT NULL DEFAULT 'RESIDENTIAL_SINGLE',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_household_occupancy_type CHECK (
        occupancy_type IN ('RESIDENTIAL_SINGLE', 'APARTMENT_UNIT', 'COMMERCIAL_SHOP', 'INSTITUTIONAL')
    ),
    CONSTRAINT uq_household_property_unit UNIQUE (tenant_id, property_id, unit_number),
    CONSTRAINT uq_household_identifier UNIQUE (tenant_id, household_identifier)
);

CREATE INDEX IF NOT EXISTS idx_households_tenant_id ON households(tenant_id);
CREATE INDEX IF NOT EXISTS idx_households_property ON households(tenant_id, property_id);
CREATE INDEX IF NOT EXISTS idx_households_qr ON households(tenant_id, qr_code_hash) WHERE qr_code_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_households_active ON households(tenant_id, is_active);

-- 2. Household Occupants Table (Citizen-to-Household Access Mapping)
CREATE TABLE IF NOT EXISTS household_occupants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    citizen_user_id UUID NOT NULL,
    occupancy_role VARCHAR(32) NOT NULL DEFAULT 'PRIMARY_RESIDENT',
    is_billing_contact BOOLEAN NOT NULL DEFAULT FALSE,
    can_submit_appeals BOOLEAN NOT NULL DEFAULT TRUE,
    valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_occupancy_role CHECK (
        occupancy_role IN ('PRIMARY_RESIDENT', 'CO_RESIDENT', 'PROPERTY_OWNER', 'TENANT', 'CARETAKER')
    ),
    CONSTRAINT chk_occupant_valid_dates CHECK (
        valid_to IS NULL OR valid_to >= valid_from
    ),
    CONSTRAINT uq_household_citizen_occupant UNIQUE (tenant_id, household_id, citizen_user_id)
);

CREATE INDEX IF NOT EXISTS idx_occupants_tenant_id ON household_occupants(tenant_id);
CREATE INDEX IF NOT EXISTS idx_occupants_household ON household_occupants(tenant_id, household_id);
CREATE INDEX IF NOT EXISTS idx_occupants_citizen ON household_occupants(tenant_id, citizen_user_id);

-- 3. Compliance Inspections Table (Driver Gate Stops & Segregation Outcomes)
CREATE TABLE IF NOT EXISTS compliance_inspections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    property_id UUID NOT NULL,
    stop_log_id UUID,
    driver_user_id UUID NOT NULL,
    vehicle_id UUID,
    inspection_timestamp TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    inspection_outcome VARCHAR(32) NOT NULL,
    safety_hazard_category VARCHAR(32) NOT NULL DEFAULT 'NONE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_inspection_outcome CHECK (
        inspection_outcome IN ('COMPLIANT', 'MIXED_WASTE', 'UNSAFE_HAZARDOUS', 'INACCESSIBLE')
    ),
    CONSTRAINT chk_inspection_safety_hazard CHECK (
        safety_hazard_category IN ('NONE', 'BIO_MEDICAL', 'CHEMICAL', 'SHARP', 'TOXIC', 'CORPSES')
    )
);

CREATE INDEX IF NOT EXISTS idx_inspections_tenant_id ON compliance_inspections(tenant_id);
CREATE INDEX IF NOT EXISTS idx_inspections_household ON compliance_inspections(tenant_id, household_id, inspection_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_property ON compliance_inspections(tenant_id, property_id, inspection_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_driver ON compliance_inspections(tenant_id, driver_user_id, inspection_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_outcome ON compliance_inspections(tenant_id, inspection_outcome);
CREATE INDEX IF NOT EXISTS idx_inspections_stop_log ON compliance_inspections(tenant_id, stop_log_id) WHERE stop_log_id IS NOT NULL;

-- 4. Violation Reports Table (Driver Contamination Reports for Supervisor Review)
CREATE TABLE IF NOT EXISTS violation_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    inspection_id UUID NOT NULL REFERENCES compliance_inspections(id) ON DELETE CASCADE,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    property_id UUID NOT NULL,
    reported_by_driver_id UUID NOT NULL,
    violation_category VARCHAR(64) NOT NULL,
    severity_level VARCHAR(16) NOT NULL DEFAULT 'MEDIUM',
    driver_notes TEXT,
    workflow_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_REVIEW',
    supervisor_reviewer_id UUID,
    reviewed_at TIMESTAMPTZ,
    supervisor_notes TEXT,
    supervisor_decision VARCHAR(32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_violation_severity CHECK (
        severity_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')
    ),
    CONSTRAINT chk_violation_workflow_status CHECK (
        workflow_status IN ('PENDING_REVIEW', 'WARNING_ISSUED', 'PENALTY_RECOMMENDED', 'DISMISSED', 'ACTIONED')
    ),
    CONSTRAINT chk_violation_supervisor_decision CHECK (
        supervisor_decision IS NULL OR supervisor_decision IN ('ISSUE_WARNING', 'RECOMMEND_PENALTY', 'DISMISS', 'REINSPECT')
    ),
    CONSTRAINT uq_violation_inspection UNIQUE (tenant_id, inspection_id)
);

CREATE INDEX IF NOT EXISTS idx_violations_tenant_id ON violation_reports(tenant_id);
CREATE INDEX IF NOT EXISTS idx_violations_pending ON violation_reports(tenant_id, workflow_status) WHERE workflow_status = 'PENDING_REVIEW';
CREATE INDEX IF NOT EXISTS idx_violations_household ON violation_reports(tenant_id, household_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_violations_property ON violation_reports(tenant_id, property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_violations_driver ON violation_reports(tenant_id, reported_by_driver_id, created_at DESC);

-- 5. Violation Evidence Table (Cryptographically Verified Photo Evidence)
CREATE TABLE IF NOT EXISTS violation_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    violation_report_id UUID NOT NULL REFERENCES violation_reports(id) ON DELETE CASCADE,
    file_storage_uri VARCHAR(512) NOT NULL,
    sha256_hash CHAR(64) NOT NULL,
    mime_type VARCHAR(64) NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    latitude NUMERIC(10, 7),
    longitude NUMERIC(10, 7),
    accuracy_meters NUMERIC(6, 2),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_evidence_file_size CHECK (
        file_size_bytes > 0 AND file_size_bytes <= 5242880
    ),
    CONSTRAINT chk_evidence_mime_type CHECK (
        mime_type IN ('image/jpeg', 'image/png', 'image/webp')
    ),
    CONSTRAINT uq_evidence_report_hash UNIQUE (tenant_id, violation_report_id, sha256_hash)
);

CREATE INDEX IF NOT EXISTS idx_evidence_tenant_id ON violation_evidence(tenant_id);
CREATE INDEX IF NOT EXISTS idx_evidence_report ON violation_evidence(tenant_id, violation_report_id);
CREATE INDEX IF NOT EXISTS idx_evidence_hash ON violation_evidence(sha256_hash);

-- 6. Row-Level Security (RLS) Enablement & Policies
ALTER TABLE households ENABLE ROW LEVEL SECURITY;
ALTER TABLE households FORCE ROW LEVEL SECURITY;

ALTER TABLE household_occupants ENABLE ROW LEVEL SECURITY;
ALTER TABLE household_occupants FORCE ROW LEVEL SECURITY;

ALTER TABLE compliance_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_inspections FORCE ROW LEVEL SECURITY;

ALTER TABLE violation_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE violation_reports FORCE ROW LEVEL SECURITY;

ALTER TABLE violation_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE violation_evidence FORCE ROW LEVEL SECURITY;

-- 6.1 Restrictive Tenant Isolation Boundary (Mandatory across all queries)
DROP POLICY IF EXISTS tenant_isolation_households ON households;
CREATE POLICY tenant_isolation_households ON households
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_occupants ON household_occupants;
CREATE POLICY tenant_isolation_occupants ON household_occupants
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_compliance_inspections ON compliance_inspections;
CREATE POLICY tenant_isolation_compliance_inspections ON compliance_inspections
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_violation_reports ON violation_reports;
CREATE POLICY tenant_isolation_violation_reports ON violation_reports
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_violation_evidence ON violation_evidence;
CREATE POLICY tenant_isolation_violation_evidence ON violation_evidence
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 6.2 Permissive Role-Based Access Policies

-- Households
DROP POLICY IF EXISTS p_households_select ON households;
CREATE POLICY p_households_select ON households
    FOR SELECT
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'COLLECTION_STAFF', 'SUPER_ADMIN')
        OR id IN (
            SELECT household_id FROM household_occupants
            WHERE citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
    );

DROP POLICY IF EXISTS p_households_modify ON households;
CREATE POLICY p_households_modify ON households
    FOR ALL
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    );

-- Household Occupants
DROP POLICY IF EXISTS p_occupants_select ON household_occupants;
CREATE POLICY p_occupants_select ON household_occupants
    FOR SELECT
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
        OR citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
    );

DROP POLICY IF EXISTS p_occupants_modify ON household_occupants;
CREATE POLICY p_occupants_modify ON household_occupants
    FOR ALL
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    );

-- Compliance Inspections
DROP POLICY IF EXISTS p_inspections_select ON compliance_inspections;
CREATE POLICY p_inspections_select ON compliance_inspections
    FOR SELECT
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
        OR driver_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        OR household_id IN (
            SELECT household_id FROM household_occupants
            WHERE citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
    );

DROP POLICY IF EXISTS p_inspections_insert ON compliance_inspections;
CREATE POLICY p_inspections_insert ON compliance_inspections
    FOR INSERT
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('COLLECTION_STAFF', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

-- Violation Reports
DROP POLICY IF EXISTS p_violations_select ON violation_reports;
CREATE POLICY p_violations_select ON violation_reports
    FOR SELECT
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
        OR reported_by_driver_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        OR household_id IN (
            SELECT household_id FROM household_occupants
            WHERE citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
    );

DROP POLICY IF EXISTS p_violations_insert ON violation_reports;
CREATE POLICY p_violations_insert ON violation_reports
    FOR INSERT
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('COLLECTION_STAFF', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

DROP POLICY IF EXISTS p_violations_update ON violation_reports;
CREATE POLICY p_violations_update ON violation_reports
    FOR UPDATE
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
    );

-- Violation Evidence (Strictly Append-Only)
DROP POLICY IF EXISTS p_evidence_select ON violation_evidence;
CREATE POLICY p_evidence_select ON violation_evidence
    FOR SELECT
    USING (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('MUNICIPAL_ADMIN', 'FIELD_SUPERVISOR', 'SUPER_ADMIN')
        OR violation_report_id IN (
            SELECT id FROM violation_reports
            WHERE reported_by_driver_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
        OR violation_report_id IN (
            SELECT vr.id FROM violation_reports vr
            JOIN household_occupants ho ON vr.household_id = ho.household_id
            WHERE ho.citizen_user_id = NULLIF(current_setting('app.current_user_id', true), '')::UUID
        )
    );

DROP POLICY IF EXISTS p_evidence_insert ON violation_evidence;
CREATE POLICY p_evidence_insert ON violation_evidence
    FOR INSERT
    WITH CHECK (
        NULLIF(current_setting('app.current_user_role', true), '') IN ('COLLECTION_STAFF', 'FIELD_SUPERVISOR', 'MUNICIPAL_ADMIN', 'SUPER_ADMIN')
    );

-- 7. Database Grants for Runtime Application Role
GRANT SELECT, INSERT, UPDATE ON households TO waste_app_user;
GRANT SELECT, INSERT, UPDATE ON household_occupants TO waste_app_user;
GRANT SELECT, INSERT ON compliance_inspections TO waste_app_user;
GRANT SELECT, INSERT, UPDATE ON violation_reports TO waste_app_user;
GRANT SELECT, INSERT ON violation_evidence TO waste_app_user; -- Zero UPDATE or DELETE granted

