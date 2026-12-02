-- Migration: 009_direct_driver_payments.sql
-- Description: Phase 9B Direct-to-Driver Payments, Verified Receiving Accounts, Doorstep Cash Dual-Acknowledgement
-- Phase: 9B (Direct-to-Driver Mock Payments)

-- 1. Driver Receiving Accounts (Scoped to tenant & driver, verified by municipal authority)
CREATE TABLE IF NOT EXISTS driver_receiving_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    account_type VARCHAR(32) NOT NULL,
    account_identifier_masked VARCHAR(64) NOT NULL,
    account_identifier_hash VARCHAR(255) NOT NULL,
    account_holder_name VARCHAR(255) NOT NULL,
    bank_ifsc VARCHAR(16),
    verification_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_VERIFICATION',
    verified_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    verified_at TIMESTAMPTZ,
    rejection_reason TEXT,
    revoked_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    revocation_reason TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_receiving_account_type CHECK (account_type IN ('UPI_VPA', 'BANK_ACCOUNT')),
    CONSTRAINT chk_receiving_account_status CHECK (verification_status IN ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS idx_driver_rec_accts_tenant ON driver_receiving_accounts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_driver_rec_accts_driver ON driver_receiving_accounts(tenant_id, driver_user_id);
CREATE INDEX IF NOT EXISTS idx_driver_rec_accts_status ON driver_receiving_accounts(tenant_id, verification_status);

-- Enforce at most one active account per driver and account type per tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_driver_active_account
ON driver_receiving_accounts (tenant_id, driver_user_id, account_type)
WHERE is_active = TRUE;

-- 2. Driver Receiving Account Audits (Append-only audit trail)
CREATE TABLE IF NOT EXISTS driver_receiving_account_audits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES driver_receiving_accounts(id) ON DELETE CASCADE,
    driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action VARCHAR(32) NOT NULL,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_role VARCHAR(64) NOT NULL,
    previous_status VARCHAR(32),
    new_status VARCHAR(32) NOT NULL,
    notes TEXT,
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_driver_rec_audits_tenant ON driver_receiving_account_audits(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_driver_rec_audits_account ON driver_receiving_account_audits(account_id);

-- Attach immutability trigger to account audits
DROP TRIGGER IF EXISTS trg_prevent_driver_acct_audit_mutation ON driver_receiving_account_audits;
CREATE TRIGGER trg_prevent_driver_acct_audit_mutation
    BEFORE UPDATE OR DELETE ON driver_receiving_account_audits
    FOR EACH ROW
    EXECUTE FUNCTION fn_prevent_audit_log_mutation();

-- 3. Extend Payment Transactions (Additive, backward-compatible)
ALTER TABLE payment_transactions NO FORCE ROW LEVEL SECURITY;

ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS beneficiary_driver_user_id UUID REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS driver_receiving_account_id UUID REFERENCES driver_receiving_accounts(id) ON DELETE RESTRICT;
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS payment_channel VARCHAR(32) NOT NULL DEFAULT 'MUNICIPAL_ONLINE';
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS cash_status VARCHAR(32) NOT NULL DEFAULT 'NOT_APPLICABLE';

ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_payment_channel;
ALTER TABLE payment_transactions ADD CONSTRAINT chk_payment_channel
CHECK (payment_channel IN ('MUNICIPAL_ONLINE', 'DRIVER_DIGITAL_DIRECT', 'DRIVER_DOORSTEP_CASH'));

ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_payment_method;
ALTER TABLE payment_transactions ADD CONSTRAINT chk_payment_method
CHECK (payment_method IN ('ONLINE_GATEWAY', 'DOORSTEP_CASH', 'MUNICIPAL_COUNTER', 'DRIVER_DIGITAL_DIRECT'));

ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS chk_cash_status;
ALTER TABLE payment_transactions ADD CONSTRAINT chk_cash_status
CHECK (cash_status IN ('NOT_APPLICABLE', 'REPORTED_PENDING_ACK', 'ACKNOWLEDGED_BY_CITIZEN', 'SUPERVISOR_VERIFIED', 'CASH_DISPUTED', 'REVERSED'));

CREATE INDEX IF NOT EXISTS idx_pay_tx_beneficiary_driver ON payment_transactions(tenant_id, beneficiary_driver_user_id);
CREATE INDEX IF NOT EXISTS idx_pay_tx_cash_status ON payment_transactions(tenant_id, cash_status);

ALTER TABLE payment_transactions FORCE ROW LEVEL SECURITY;

-- 4. Cash Collection Acknowledgements (Dual-acknowledgement & dispute storage)
CREATE TABLE IF NOT EXISTS cash_collection_acknowledgements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    payment_transaction_id UUID NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
    bill_id UUID NOT NULL REFERENCES bills(id) ON DELETE RESTRICT,
    driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    citizen_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    amount_minor_units BIGINT NOT NULL,
    collection_reference VARCHAR(64) NOT NULL,
    verification_method VARCHAR(32) NOT NULL DEFAULT 'CITIZEN_OTP',
    otp_hash VARCHAR(255),
    otp_expires_at TIMESTAMPTZ,
    otp_attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    verification_status VARCHAR(32) NOT NULL DEFAULT 'REPORTED_PENDING_ACK',
    acknowledged_at TIMESTAMPTZ,
    supervisor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    supervisor_verified_at TIMESTAMPTZ,
    supervisor_notes TEXT,
    dispute_reason TEXT,
    disputed_at TIMESTAMPTZ,
    reversal_reason TEXT,
    reversed_at TIMESTAMPTZ,
    reversed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    is_demo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_cash_ack_status CHECK (verification_status IN ('REPORTED_PENDING_ACK', 'ACKNOWLEDGED_BY_CITIZEN', 'SUPERVISOR_VERIFIED', 'CASH_DISPUTED', 'REVERSED')),
    CONSTRAINT chk_cash_verification_method CHECK (verification_method IN ('CITIZEN_OTP', 'CITIZEN_PORTAL_CONFIRM', 'SUPERVISOR_PHYSICAL_STUB')),
    CONSTRAINT uq_tenant_collection_reference UNIQUE (tenant_id, collection_reference),
    CONSTRAINT uq_tx_cash_acknowledgement UNIQUE (payment_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_cash_ack_tenant ON cash_collection_acknowledgements(tenant_id);
CREATE INDEX IF NOT EXISTS idx_cash_ack_bill ON cash_collection_acknowledgements(tenant_id, bill_id);
CREATE INDEX IF NOT EXISTS idx_cash_ack_driver ON cash_collection_acknowledgements(tenant_id, driver_user_id);
CREATE INDEX IF NOT EXISTS idx_cash_ack_citizen ON cash_collection_acknowledgements(tenant_id, citizen_user_id);
CREATE INDEX IF NOT EXISTS idx_cash_ack_status ON cash_collection_acknowledgements(tenant_id, verification_status);

-- 5. Seed Direct-Fee Model Pass-Through Account in Chart of Accounts
-- Account 2050: Due to Independent Collection Drivers / Contractor Payable
ALTER TABLE chart_of_accounts NO FORCE ROW LEVEL SECURITY;

INSERT INTO chart_of_accounts (tenant_id, account_code, account_name, account_type, normal_balance, is_active, is_demo)
SELECT
    t.id,
    '2050',
    'Due to Independent Collection Drivers',
    'LIABILITY',
    'CREDIT',
    TRUE,
    t.is_demo
FROM tenants t
WHERE NOT EXISTS (
    SELECT 1 FROM chart_of_accounts coa
    WHERE coa.tenant_id = t.id AND coa.account_code = '2050'
);

ALTER TABLE chart_of_accounts FORCE ROW LEVEL SECURITY;

-- 6. Demo Inheritance Triggers
DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_driver_accounts ON driver_receiving_accounts;
CREATE TRIGGER trg_enforce_tenant_demo_driver_accounts
    BEFORE INSERT OR UPDATE ON driver_receiving_accounts
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_driver_audits ON driver_receiving_account_audits;
CREATE TRIGGER trg_enforce_tenant_demo_driver_audits
    BEFORE INSERT OR UPDATE ON driver_receiving_account_audits
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

DROP TRIGGER IF EXISTS trg_enforce_tenant_demo_cash_ack ON cash_collection_acknowledgements;
CREATE TRIGGER trg_enforce_tenant_demo_cash_ack
    BEFORE INSERT OR UPDATE ON cash_collection_acknowledgements
    FOR EACH ROW
    EXECUTE FUNCTION fn_enforce_tenant_demo_inheritance();

-- 7. Row-Level Security (RLS) Enablement & Enforcement
ALTER TABLE driver_receiving_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_receiving_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE driver_receiving_account_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_receiving_account_audits FORCE ROW LEVEL SECURITY;

ALTER TABLE cash_collection_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_collection_acknowledgements FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_driver_rec_accts ON driver_receiving_accounts;
CREATE POLICY tenant_isolation_driver_rec_accts ON driver_receiving_accounts
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_driver_rec_audits ON driver_receiving_account_audits;
CREATE POLICY tenant_isolation_driver_rec_audits ON driver_receiving_account_audits
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

DROP POLICY IF EXISTS tenant_isolation_cash_ack ON cash_collection_acknowledgements;
CREATE POLICY tenant_isolation_cash_ack ON cash_collection_acknowledgements
    FOR ALL
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::UUID);

-- 8. Grant DML Permissions to waste_app_user
GRANT SELECT, INSERT, UPDATE ON
    driver_receiving_accounts,
    driver_receiving_account_audits,
    cash_collection_acknowledgements
TO waste_app_user;
