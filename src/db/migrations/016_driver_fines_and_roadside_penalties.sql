-- Migration: 016_driver_fines_and_roadside_penalties.sql
-- Description: Driver statutory fine issuance for non-segregated doorstep waste & roadside littering with photo proof
-- Role: waste_migration_user

-- 1. Table: compliance_fines (Statutory segregation fines issued by drivers to households/properties)
CREATE TABLE IF NOT EXISTS compliance_fines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    fine_number VARCHAR(64) NOT NULL,
    household_id UUID REFERENCES households(id) ON DELETE SET NULL,
    property_id UUID REFERENCES properties(id) ON DELETE CASCADE,
    driver_user_id UUID NOT NULL REFERENCES users(id),
    vehicle_id UUID,
    violation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    scheduled_waste_category VARCHAR(64) NOT NULL,
    waste_category_presented VARCHAR(64) NOT NULL,
    violation_reason TEXT NOT NULL,
    fine_amount_paise INTEGER NOT NULL CHECK (fine_amount_paise >= 0),
    photo_evidence_data TEXT,
    notes TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'PAID', 'DISPUTED', 'WAIVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_compliance_fine_number UNIQUE (tenant_id, fine_number)
);

CREATE INDEX IF NOT EXISTS idx_compliance_fines_tenant ON compliance_fines(tenant_id);
CREATE INDEX IF NOT EXISTS idx_compliance_fines_driver ON compliance_fines(tenant_id, driver_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_compliance_fines_household ON compliance_fines(tenant_id, household_id) WHERE household_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_compliance_fines_property ON compliance_fines(tenant_id, property_id);

-- 2. Table: roadside_littering_fines (Illegal roadside dumping / blackspot penalties issued by drivers)
CREATE TABLE IF NOT EXISTS roadside_littering_fines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    fine_number VARCHAR(64) NOT NULL,
    driver_user_id UUID NOT NULL REFERENCES users(id),
    vehicle_id UUID,
    location_street VARCHAR(255) NOT NULL,
    ward_id UUID REFERENCES wards(id) ON DELETE SET NULL,
    locality_id UUID REFERENCES localities(id) ON DELETE SET NULL,
    offender_description TEXT NOT NULL,
    violation_type VARCHAR(64) NOT NULL DEFAULT 'ILLEGAL_ROADSIDE_DUMPING',
    fine_amount_paise INTEGER NOT NULL CHECK (fine_amount_paise >= 0),
    photo_evidence_data TEXT NOT NULL,
    driver_notes TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'PAID', 'DISPUTED', 'WAIVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_roadside_fine_number UNIQUE (tenant_id, fine_number)
);

CREATE INDEX IF NOT EXISTS idx_roadside_fines_tenant ON roadside_littering_fines(tenant_id);
CREATE INDEX IF NOT EXISTS idx_roadside_fines_driver ON roadside_littering_fines(tenant_id, driver_user_id, created_at DESC);

-- 3. RLS enablement & policies
ALTER TABLE compliance_fines ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_fines FORCE ROW LEVEL SECURITY;

ALTER TABLE roadside_littering_fines ENABLE ROW LEVEL SECURITY;
ALTER TABLE roadside_littering_fines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_compliance_fines ON compliance_fines;
CREATE POLICY tenant_isolation_compliance_fines ON compliance_fines
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_roadside_fines ON roadside_littering_fines;
CREATE POLICY tenant_isolation_roadside_fines ON roadside_littering_fines
    AS RESTRICTIVE
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- Permissive policies for staff and drivers
DROP POLICY IF EXISTS driver_compliance_fines_all ON compliance_fines;
CREATE POLICY driver_compliance_fines_all ON compliance_fines
    FOR ALL
    TO PUBLIC
    USING (true)
    WITH CHECK (true);

-- Database Grants for Runtime Application Role
GRANT SELECT, INSERT, UPDATE ON compliance_fines TO waste_app_user;
GRANT SELECT, INSERT, UPDATE ON roadside_littering_fines TO waste_app_user;


DROP POLICY IF EXISTS driver_roadside_fines_all ON roadside_littering_fines;
CREATE POLICY driver_roadside_fines_all ON roadside_littering_fines
    FOR ALL
    TO PUBLIC
    USING (true)
    WITH CHECK (true);

-- Database Grants for Runtime Application Role
GRANT SELECT, INSERT, UPDATE ON compliance_fines TO waste_app_user;
GRANT SELECT, INSERT, UPDATE ON roadside_littering_fines TO waste_app_user;

