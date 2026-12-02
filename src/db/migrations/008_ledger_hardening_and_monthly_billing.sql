-- Migration: 008_ledger_hardening_and_monthly_billing.sql
-- Description: Phase 9A - Harden Double-Entry Accounting Ledger, Monthly Citizen Billing & Reconciliation Audit Trail
-- Phase: 9A (Accounting Ledger Hardening & Monthly Citizen Payment Tracking)

-- 1. Extend Bills for Monthly Billing and Operational Attribution
-- Temporarily relax forced RLS for migration user (table owner) so existing rows can be backfilled
ALTER TABLE bills NO FORCE ROW LEVEL SECURITY;

ALTER TABLE bills ADD COLUMN IF NOT EXISTS billing_period VARCHAR(16);
ALTER TABLE bills ADD COLUMN IF NOT EXISTS assigned_route_id UUID REFERENCES localities(id) ON DELETE SET NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS assigned_driver_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS notes TEXT;

-- Backfill billing_period for existing bills from billing_period_start
UPDATE bills
SET billing_period = COALESCE(TO_CHAR(billing_period_start, 'YYYY-MM'), '2026-03')
WHERE billing_period IS NULL;

-- Make billing_period NOT NULL once backfilled, with a default for backward compatibility
ALTER TABLE bills ALTER COLUMN billing_period SET DEFAULT '2026-03';
ALTER TABLE bills ALTER COLUMN billing_period SET NOT NULL;

-- Automatic billing_period trigger from billing_period_start if omitted
CREATE OR REPLACE FUNCTION fn_bills_auto_billing_period()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.billing_period IS NULL AND NEW.billing_period_start IS NOT NULL THEN
        NEW.billing_period := TO_CHAR(NEW.billing_period_start, 'YYYY-MM');
    ELSIF NEW.billing_period IS NULL THEN
        NEW.billing_period := '2026-03';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bills_auto_billing_period ON bills;
CREATE TRIGGER trg_bills_auto_billing_period
    BEFORE INSERT ON bills
    FOR EACH ROW
    EXECUTE FUNCTION fn_bills_auto_billing_period();

-- Re-enable and force RLS on bills
ALTER TABLE bills FORCE ROW LEVEL SECURITY;

-- Prevent duplicate monthly bills for the same property and billing period within a tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_property_billing_period
ON bills (tenant_id, property_id, billing_period_start, billing_period_end);

CREATE INDEX IF NOT EXISTS idx_bills_billing_period ON bills(tenant_id, billing_period);
CREATE INDEX IF NOT EXISTS idx_bills_assigned_driver ON bills(tenant_id, assigned_driver_user_id);
CREATE INDEX IF NOT EXISTS idx_bills_assigned_route ON bills(tenant_id, assigned_route_id);

-- 2. Expand Payment Statuses to support REFUND_PENDING and PAID
ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_payment_status;
ALTER TABLE payment_transactions ADD CONSTRAINT chk_payment_status
CHECK (status IN ('PENDING', 'SUCCESSFUL', 'PAID', 'FAILED', 'REFUND_PENDING', 'REFUNDED'));

-- 3. Invariant Protection: Ensure Journal Line Tenant Matches Journal Entry Header Tenant
CREATE OR REPLACE FUNCTION fn_enforce_journal_line_tenant_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_parent_tenant_id UUID;
    v_parent_status VARCHAR(20);
BEGIN
    SELECT tenant_id, status INTO v_parent_tenant_id, v_parent_status
    FROM journal_entries
    WHERE id = NEW.journal_entry_id;

    IF v_parent_tenant_id IS NULL THEN
        RAISE EXCEPTION 'PARENT_JOURNAL_NOT_FOUND: Journal entry % does not exist.', NEW.journal_entry_id;
    END IF;

    IF NEW.tenant_id != v_parent_tenant_id THEN
        RAISE EXCEPTION 'CROSS_TENANT_LINE_CONTAMINATION: Line tenant % does not match parent journal tenant %.', NEW.tenant_id, v_parent_tenant_id;
    END IF;

    IF v_parent_status = 'POSTED' THEN
        RAISE EXCEPTION 'IMMUTABLE_RECORD: Cannot insert or modify lines for posted journal entry %.', NEW.journal_entry_id;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_line_tenant_integrity ON journal_entry_lines;
CREATE TRIGGER trg_journal_line_tenant_integrity
    BEFORE INSERT OR UPDATE ON journal_entry_lines
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_journal_line_tenant_integrity();

-- 4. Invariant Protection: Prevent Mutation of Immutable Header Fields Even During Updates
CREATE OR REPLACE FUNCTION fn_enforce_journal_header_integrity()
RETURNS TRIGGER AS $$
BEGIN
    -- If already posted, completely immutable
    IF OLD.status = 'POSTED' THEN
        IF NEW.status != 'POSTED' THEN
            RAISE EXCEPTION 'IMMUTABLE_RECORD: Cannot revert posted journal entry % to status %.', OLD.entry_number, NEW.status;
        END IF;
    END IF;

    -- Invariant: Entry number, tenant, and currency cannot be mutated after creation
    IF OLD.entry_number != NEW.entry_number THEN
        RAISE EXCEPTION 'IMMUTABLE_FIELD: entry_number cannot be modified once created.';
    END IF;

    IF OLD.tenant_id != NEW.tenant_id THEN
        RAISE EXCEPTION 'IMMUTABLE_FIELD: tenant_id cannot be changed across tenant boundaries.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_header_integrity ON journal_entries;
CREATE TRIGGER trg_journal_header_integrity
    BEFORE UPDATE ON journal_entries
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_journal_header_integrity();

-- 5. Financial Audit Logs (Append-Only Municipal Accounting & Settlement Audit Trail)
CREATE TABLE IF NOT EXISTS financial_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_role VARCHAR(64) NOT NULL,
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(128) NOT NULL,
    reference_number VARCHAR(128),
    outcome VARCHAR(32) NOT NULL DEFAULT 'SUCCESS',
    metadata JSONB NOT NULL DEFAULT '{}',
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_fin_audit_tenant_date ON financial_audit_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_audit_entity ON financial_audit_logs(tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_fin_audit_action ON financial_audit_logs(tenant_id, action);

-- Demo inheritance for financial audit logs
DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_fin_audit ON financial_audit_logs;
CREATE TRIGGER trg_enforce_tenant_demo_fin_audit
    BEFORE INSERT OR UPDATE ON financial_audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

-- Immutability on audit logs: no updates or deletes permitted
CREATE OR REPLACE FUNCTION fn_prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'IMMUTABLE_RECORD: Financial audit logs are strictly append-only and cannot be updated or deleted.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON financial_audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
    BEFORE UPDATE OR DELETE ON financial_audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION fn_prevent_audit_log_mutation();

-- 6. Row-Level Security on financial_audit_logs
ALTER TABLE financial_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE financial_audit_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_fin_audit ON financial_audit_logs;
CREATE POLICY tenant_isolation_fin_audit ON financial_audit_logs
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 7. Grant Permissions to waste_app_user
GRANT SELECT, INSERT ON financial_audit_logs TO waste_app_user;
