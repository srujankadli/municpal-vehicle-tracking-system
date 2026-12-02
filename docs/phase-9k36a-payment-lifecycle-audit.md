# Phase 9K.36A — Realistic Local Payment Lifecycle Audit & Architecture Review

**Date:** 2026-10-26  
**Auditor:** Antigravity Autonomous Agent  
**Environment:** Local Development / Windows Pilot Environment  
**Workspace:** `d:\project`

---

## 1. Executive Summary & Objective

The objective of Phase 9K.36A is to make the municipal waste-management platform's digital payment journey realistic, resilient, and fully testable against its real local PostgreSQL database without selecting or connecting a commercial payment gateway.

This audit reviews:
1. The existing billing, payment, receipt, authentication, tenant-isolation, database migration, and frontend checkout flows.
2. Features that are working vs. features that are incomplete or missing.
3. The end-to-end trace from an outstanding bill to checkout, simulation outcomes, state transitions, double-entry ledger postings, and receipt generation.
4. The implementation plan for the provider-neutral local simulation mode.

---

## 2. End-to-End Payment Flow Trace

```mermaid
sequenceDiagram
    autonumber
    actor Citizen as Citizen (Sunita Patel)
    participant UI as Frontend (CitizenBills.tsx)
    participant API as Payment Routes (/api/v1/payments)
    participant Svc as PaymentService
    participant Adapter as MockPaymentGatewayAdapter
    participant DB as PostgreSQL (waste_management_dev)
    participant Ledger as AccountingService (GL)

    Citizen->>UI: Views outstanding bill (BILL-VHMC-2026-03)
    UI->>API: GET /api/v1/payments/bills
    API->>DB: SELECT * FROM bills WHERE citizen_user_id = $1 (RLS enforced)
    DB-->>UI: Returns bill (Amount Due: ₹150.00, Status: UNPAID)
    Citizen->>UI: Clicks "💳 Pay Online" (Opens Checkout Modal)
    Citizen->>UI: Selects Payment Channel & Simulation Outcome
    Citizen->>UI: Clicks "Execute Sandbox Simulation"
    UI->>API: POST /api/v1/payments/create-order (billId, amount, idempotencyKey)
    API->>Svc: createPaymentOrder(citizenUserId, tenantId, input)
    Svc->>DB: Lock bill FOR UPDATE; Validate ownership, status != PAID, amount <= outstanding
    Svc->>Adapter: createOrder({ amountMinorUnits, currency, receiptNumber })
    Adapter-->>Svc: Returns gatewayOrderId (order_mock_gateway_...)
    Svc->>DB: INSERT INTO payment_transactions (status: PENDING, receipt_number, gateway_order_id)
    Svc-->>UI: Returns { payment, order }
    UI->>API: POST /api/v1/payments/sandbox/simulate-outcome (paymentTxId, outcome)
    API->>Svc: simulateSandboxOutcome(userId, tenantId, role, { outcome })
    Svc->>Adapter: generateWebhookSignature(payload, mockSecret)
    Svc->>Svc: handleWebhook('MOCK_GATEWAY', payload, headers)
    Svc->>DB: Lock payment_transactions FOR UPDATE
    alt Outcome: SUCCESS (Captured)
        Svc->>DB: UPDATE bills SET amount_paid = amount_due, status = 'PAID'
        Svc->>Ledger: Post balanced journal entry (Dr 1030 / Cr 1040)
        Svc->>DB: UPDATE payment_transactions SET status = 'SUCCESSFUL', gateway_payment_id
        Svc->>DB: INSERT INTO payment_events (processing_status: 'PROCESSED')
    else Outcome: FAILURE / CANCELLED / TIMEOUT
        Svc->>DB: UPDATE payment_transactions SET status = 'FAILED', failure_reason
        Svc->>DB: Bill remains UNPAID; No ledger posting
        Svc->>DB: INSERT INTO payment_events (processing_status: 'PROCESSED')
    end
    Svc-->>UI: Returns enriched transaction with receipt & status
    UI->>UI: Displays Receipt Reference & Done / Retry option
    UI->>API: Refreshes bills list (GET /api/v1/payments/bills)
```

---

## 3. Current Implementation Status: Working vs. Missing

### 3.1. Working Features (Preserve & Do Not Rebuild)
1. **Server-Side Validation & Security:**
   - Bill ownership verification: Citizen must own the bill or the linked property.
   - Overpayment protection: `amountMinor <= outstanding`.
   - Terminal state protection: Block payments on already `PAID` or `CANCELLED` bills.
   - Tenant isolation: Strict SQL RLS (`app.current_tenant_id`) prevents cross-tenant access.
   - Dual-layer rate limiting: Pre-auth IP flood limiter + user/tenant quota limiter.
2. **Double-Entry General Ledger Integration:**
   - On payment capture, creates balanced journal entry:
     - Central Gateway: Debit 1030 (Gateway Clearing) / Credit 1040 (Accounts Receivable).
     - Direct Driver: Debit 2050 (Due to Independent Drivers) / Credit 1040 (Accounts Receivable).
3. **Webhook Processing & Deduplication:**
   - HMAC SHA-256 constant-time signature verification (`crypto.timingSafeEqual`).
   - Provider-scoped event deduplication via `payment_events` table (returns `DUPLICATE_IGNORED`).
   - Transaction row-level locking (`FOR UPDATE`) preventing race conditions.
4. **Receipt Generation & History:**
   - Unique receipt numbers generated per tenant (`REC-YYYY-XXXX`).
   - Persisted in `payment_transactions` and viewable in `PaymentHistory.tsx`.

### 3.2. Missing or Incomplete Features
1. **Simulation Outcome Coverage:**
   - `simulateSandboxOutcome` currently only supports `SUCCESS`, `FAILURE`, and `PENDING`.
   - Missing: `CANCELLED` (user abandons session at checkout).
   - Missing: `TIMEOUT` (bank/gateway session expires).
   - Missing: `DUPLICATE_NOTIFICATION` (testing replay defense and verifying zero duplicate bill credits).
2. **Safe Retry Flow in UI:**
   - When a payment fails, times out, or is cancelled, the UI needs a clear, seamless "Retry Payment" workflow that creates a new attempt for the unpaid bill with a fresh idempotency key.
3. **Explicit Provider-Neutral Local Simulation Adapter Identity:**
   - `MockPaymentGatewayAdapter` must explicitly expose its simulation mode identity (`LOCAL_SIMULATION_MOCK`), ensuring zero ambiguity that real money is not moving.
4. **Prominent Local Simulation Disclosures:**
   - Ensure the UI uniformly and prominently labels all steps as **LOCAL SIMULATION — NO MONEY MOVES**.

---

## 4. Implementation Plan

1. **Provider-Neutral Adapter Enhancement (`src/services/payment-gateway.adapter.ts`):**
   - Formalize `LocalSimulationPaymentAdapter` extending `MockPaymentGatewayAdapter` with explicit simulation mode identifier and provider neutrality.
2. **Backend Payment Service Enhancement (`src/services/payment.service.ts` & `src/types/payment.types.ts`):**
   - Add support in `simulateSandboxOutcome` for `CANCELLED` and `TIMEOUT`.
   - Add explicit support for `DUPLICATE_NOTIFICATION` testing (replaying captured webhook to verify `DUPLICATE_IGNORED` and invariant check that the bill balance is never altered twice).
   - Ensure `simulateSandboxOutcome` validates that the requesting citizen owns the transaction.
3. **Frontend Citizen Bills Modal Enhancement (`frontend/src/screens/citizen/CitizenBills.tsx`):**
   - Add buttons for `CANCELLED` (User Cancelled) and `TIMEOUT` (Gateway Timeout).
   - Add a "Test Duplicate Webhook Callback" action for completed payments.
   - Prominently display **LOCAL SIMULATION — NO MONEY MOVES** badge in the header, review card, and completion view.
   - Add a seamless "Retry Payment" button when an attempt is declined, cancelled, or timed out.
4. **Comprehensive Test Suite (`tests/payment-lifecycle.test.ts`):**
   - Test successful simulated payment and persisted receipt.
   - Test declined, cancelled, and timed-out attempts.
   - Test duplicate callbacks and retries (verifying zero double-payment).
   - Test amount tampering, cross-tenant bill payment rejection, and unauthorized access.
   - Test concurrent attempts on the same bill.
