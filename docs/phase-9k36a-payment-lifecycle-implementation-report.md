# Phase 9K.36A — Realistic Local Payment Lifecycle Implementation Report

**Executive Status:** Complete  
**Date:** 2026-10-26  
**Environment:** Local Development (Embedded PostgreSQL 18.4, Node.js v22.14.0, Vite Frontend)  
**Provider Mode:** `LOCAL_SIMULATION_MOCK` (`MOCK_GATEWAY`)  
**Safety Invariants Maintained:**
- `doorstepCashEnabled = false`
- `accountingPolicyConfirmed = false`
- `taxPolicyConfirmed = false`
- `PAYMENT_DEFAULT_PROVIDER = 'MOCK_GATEWAY'`
- Real payment gateway calls and commercial credentials strictly disabled
- Development database preserved intact without resets or schema drops

---

## 1. Executive Summary

In Phase 9K.36A, the municipal waste-management platform's digital payment lifecycle was enhanced to provide a realistic, end-to-end local payment journey without requiring live commercial gateways or real money movement. 

The implementation was built upon the existing PostgreSQL backend architecture and multi-tenant schema (`payment_transactions`, `payment_events`, `journal_entries`, `journal_entry_lines`, and `bills`). The local simulator was augmented with support for all lifecycle outcomes—**SUCCESS (Capture)**, **DECLINE (Bank Failure)**, **CANCELLED (Citizen Abandoned)**, **TIMEOUT (Gateway Timeout)**, **PENDING (Gateway Hold)**, and **DUPLICATE_NOTIFICATION (Webhook Deduplication)**—with strict idempotency, row-level concurrency locking, automated balanced ledger journal creation, and safe citizen retry flows.

---

## 2. Summary of Changes Made

### A. Backend Domain & Gateway Adapters
1. **`src/types/payment.types.ts`**:
   - Expanded `SandboxPaymentOutcome` to include `'SUCCESS' | 'FAILURE' | 'PENDING' | 'CANCELLED' | 'TIMEOUT' | 'DUPLICATE_NOTIFICATION'`.
   - Maintained type compatibility across order creation and webhook verification.
2. **`src/services/payment-gateway.adapter.ts`**:
   - Implemented `isSimulationMode(): boolean` returning `true`.
   - Implemented `getSimulationModeName(): string` returning `'LOCAL_SIMULATION_MOCK'`.
   - Exported `LocalSimulationPaymentAdapter` as an alias for `MockPaymentGatewayAdapter`.
3. **`src/api/v1/payment.routes.ts`**:
   - Updated validation schema for `POST /api/v1/payments/sandbox/simulate-outcome` to accept all six simulation outcomes (`SUCCESS`, `FAILURE`, `PENDING`, `CANCELLED`, `TIMEOUT`, `DUPLICATE_NOTIFICATION`).
4. **`src/services/payment.service.ts`**:
   - Enhanced `simulateSandboxOutcome()` to handle:
     - `CANCELLED`: Dispatches simulated user-cancellation event to webhook handler, updates transaction to `status = 'FAILED'`, records `failure_reason = 'USER_CANCELLED: ...'`, and preserves bill as `UNPAID` so it can be retried safely.
     - `TIMEOUT`: Dispatches simulated gateway-timeout event to webhook handler, updates transaction to `status = 'FAILED'`, records `failure_reason = 'GATEWAY_TIMEOUT: ...'`, and preserves bill as `UNPAID`.
     - `DUPLICATE_NOTIFICATION`: Dispatches duplicate webhook callback for previously completed transactions, verifies deduplication logic, and safely reports `DUPLICATE_IGNORED` without posting duplicate ledger entries or double-crediting bills.
     - Preserved `status: 'ALREADY_COMPLETED'` on re-simulating `SUCCESS` for idempotent backward compatibility.

### B. Frontend UI & Centralized API Client
1. **`frontend/src/types/api.types.ts`**:
   - Extended `SandboxPaymentOutcome` to include `'SUCCESS' | 'FAILURE' | 'PENDING' | 'CANCELLED' | 'TIMEOUT' | 'DUPLICATE_NOTIFICATION'`.
2. **`frontend/src/screens/citizen/CitizenBills.tsx`**:
   - Added prominent warning banner: `LOCAL SIMULATION — NO MONEY MOVES: Simulated local mock transaction for municipal pilot verification. Real payment gateway connections are strictly disabled.`
   - Extended the simulation outcome selector grid to expose all 6 simulation outcomes:
     - ✅ `SUCCESS (Capture)`
     - ❌ `DECLINE (Bank Decline)`
     - 🚫 `CANCELLED (User Cancelled)`
     - ⏱️ `TIMEOUT (Gateway Timeout)`
     - ⏳ `PENDING (Hold)`
     - 🔁 `DUPLICATE (Test Webhook)`
   - Added rich outcome representation in the completed checkout modal with contextual icons and status badges.
   - Added `🔄 Retry Payment (New Order)` button in the modal when an attempt is declined, cancelled, or timed out, returning the citizen to review to initiate a fresh order without reloading the page.

### C. Database Changes
- **No breaking migrations or destructive schema modifications were made.**
- Built upon existing constraints:
  - `payment_transactions.chk_payment_status` (`CHECK (status IN ('PENDING', 'SUCCESSFUL', 'PAID', 'FAILED', 'REFUND_PENDING', 'REFUNDED'))`).
  - `bills.uq_tenant_property_billing_period` (`UNIQUE (tenant_id, property_id, billing_period_start, billing_period_end)`).
  - `payment_events.uq_gateway_event` (`UNIQUE (gateway_provider, gateway_event_id)`).
  - `journal_entries.uq_tenant_business_event` (`UNIQUE (tenant_id, business_event_type, business_event_id)`).

---

## 3. Automated Test Suite & Verification Results

A dedicated end-to-end integration test suite was created in `tests/payment-lifecycle.test.ts` executing against an isolated PostgreSQL instance.

### Test Matrix and Results

| # | Test Suite / Spec | Result | Description / Coverage |
|---|-------------------|--------|------------------------|
| 1 | `should confirm adapter operates in explicitly named LOCAL_SIMULATION_MOCK mode` | **PASS** | Validates `adapter.isSimulationMode() === true` and mode name. |
| 2 | `should maintain strict safety invariants: doorstep cash disabled and mock provider default` | **PASS** | Confirms `doorstepCashEnabled = false`, `accountingPolicyConfirmed = false`, and `defaultGatewayProvider = 'MOCK_GATEWAY'`. |
| 3 | `creates an order, returns mock gateway order id and persists PENDING payment transaction` | **PASS** | Validates bill ownership, amount validation, order ID generation, and transaction insertion. |
| 4 | `simulates SUCCESS outcome: updates status to SUCCESSFUL, marks bill PAID, and generates receipt` | **PASS** | Dispatches HMAC-signed captured event, verifies transaction status, sets bill to `PAID`, records `receipt_number`, and posts balanced double-entry ledger lines (Dr 1030 Clearing / Cr 1040 AR). |
| 5 | `allows citizen to fetch verified payment details and receipt by transaction ID` | **PASS** | Confirms citizen can fetch payment receipt and details via `GET /api/v1/payments/:id`. |
| 6 | `simulating FAILURE marks transaction FAILED with decline reason, leaving bill UNPAID` | **PASS** | Validates decline reason persistence, `status = 'FAILED'`, bill remaining `UNPAID`, and 0 journal entries posted. |
| 7 | `simulating CANCELLED marks transaction FAILED with citizen cancellation reason, leaving bill UNPAID` | **PASS** | Validates user cancellation reason, `status = 'FAILED'`, bill remaining `UNPAID`. |
| 8 | `simulating TIMEOUT marks transaction FAILED with gateway timeout reason, leaving bill UNPAID` | **PASS** | Validates gateway timeout reason, `status = 'FAILED'`, bill remaining `UNPAID`. |
| 9 | `allows citizen to retry by creating a new order and settling the unpaid bill` | **PASS** | Confirms citizen can initiate a new order after failure/cancellation and successfully settle the bill. |
| 10 | `processes first webhook capture successfully and marks bill PAID` | **PASS** | Validates HMAC signature verification on `POST /api/v1/webhooks/payments/mock`. |
| 11 | `duplicate webhook with same event ID returns DUPLICATE_IGNORED and does NOT double-credit bill` | **PASS** | Tests event deduplication on `payment_events(gateway_provider, gateway_event_id)` and verifies balance is not double-credited. |
| 12 | `simulating DUPLICATE_NOTIFICATION via sandbox endpoint safely reports duplicate ignored` | **PASS** | Confirms sandbox endpoint handles duplicate webhook simulation cleanly without conflict. |
| 13 | `rejects payment order with amount greater than outstanding bill balance (overpayment tampering)` | **PASS** | Validates server rejects amount tampering exceeding unpaid balance with HTTP 400. |
| 14 | `rejects payment order with zero or negative amount` | **PASS** | Validates server rejects zero or negative amounts with HTTP 400. |
| 15 | `rejects cross-tenant payment order: Oceanfront citizen cannot access or pay Verdant Hills bill` | **PASS** | Validates multi-tenant boundary: cross-tenant access returns HTTP 404. |
| 16 | `rejects unauthorized citizen trying to pay another citizen bill without ownership` | **PASS** | Validates object-level ownership: non-owner citizen in same tenant gets HTTP 403. |
| 17 | `rejects unauthenticated requests to create orders or simulate outcomes` | **PASS** | Confirms unauthenticated requests receive HTTP 401. |
| 18 | `prevents double settlement when concurrent settlements are attempted` | **PASS** | Verifies row-level lock (`SELECT ... FOR UPDATE`) prevents over-crediting during concurrent webhook deliveries. |
| 19 | `verifies transactions, receipts, and ledger journals remain intact across database client connections` | **PASS** | Confirms persistent storage of transactions, bills, and journals in PostgreSQL tables. |

### Test Execution Commands & Outputs

#### 1. Integration Test Suite (`tests/payment-lifecycle.test.ts`)
```bash
npx tsx --test tests/payment-lifecycle.test.ts
```
**Output:**
```
✔ Phase 9K.36A: Realistic Local Payment Lifecycle Integration Tests (9528.8718ms)
ℹ tests 19
ℹ suites 9
ℹ pass 19
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 11683.973
```

#### 2. Regression Protection Test Suite (`tests/payment-sandbox.test.ts`)
```bash
npx tsx --test tests/payment-sandbox.test.ts
```
**Output:**
```
✔ Phase 9K.25: Mock Payment Sandbox Simulator & End-to-End Integration Tests (9309.4387ms)
ℹ tests 12
ℹ suites 5
ℹ pass 12
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 11521.3837
```

#### 3. Frontend Unit & Logic Suite (`tests/frontend-ui.test.ts`)
```bash
npx tsx --test tests/frontend-ui.test.ts
```
**Output:**
```
✔ Phase 8: Frontend UI Logic, Formatters, API Client & Role Guards (25.3132ms)
ℹ tests 26
ℹ suites 11
ℹ pass 26
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 158.5108
```

#### 4. Frontend Production Build & TypeScript Verification
```bash
npm --prefix frontend run build
```
**Output:**
```
> frontend@0.0.0 build
> tsc -b && vite build

✓ 45 modules transformed.
dist/index.html                              1.34 kB
dist/assets/index-CqhrE1f_.css              11.71 kB
dist/assets/CitizenBills-ChbyO7hq.js        27.53 kB
dist/assets/index-D7uaV39G.js              265.39 kB
✓ built in 183ms
```

#### 5. Backend TypeScript Typecheck
```bash
npx tsc --noEmit
```
**Output:**
```
(Exit code 0 — Clean compilation, no type errors)
```

---

## 4. Architecture Trace: Citizen Payment Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor Citizen as Citizen (Sunita Patel)
    participant UI as Citizen Portal (CitizenBills.tsx)
    participant API as Payment Routes (payment.routes.ts)
    participant Svc as Payment Service (payment.service.ts)
    participant DB as PostgreSQL (waste_management_dev)
    participant Sim as Local Sim Adapter (payment-gateway.adapter.ts)
    participant Hook as Webhook Routes (webhook.routes.ts)

    Note over Citizen,UI: 1. Review Municipal Bill
    Citizen->>UI: Clicks "Pay Online" on Bill
    UI->>UI: Displays "LOCAL SIMULATION — NO MONEY MOVES" banner
    Citizen->>UI: Selects Outcome (SUCCESS / FAILURE / CANCELLED / TIMEOUT / DUP)
    Citizen->>UI: Clicks "Execute Sandbox Simulation"

    Note over UI,API: 2. Order Initiation (Server Validated)
    UI->>API: POST /api/v1/payments/create-order { billId, amountMinorUnits, idempotencyKey }
    API->>Svc: createPaymentOrder(citizenUserId, tenantId, orderInput)
    Svc->>DB: Verify Citizen Bill Ownership & Amount <= Unpaid Balance
    Svc->>Sim: createOrder({ amountMinorUnits, currency: 'INR' })
    Sim-->>Svc: Returns mock gatewayOrderId (e.g. order_mock_...)
    Svc->>DB: INSERT INTO payment_transactions (status: 'PENDING', gateway_order_id, receipt_number)
    Svc-->>API: Returns PaymentTransaction (PENDING) & GatewayOrder
    API-->>UI: 201 Created

    Note over UI,API: 3. Server-Verified Simulation
    UI->>API: POST /api/v1/payments/sandbox/simulate-outcome { paymentTransactionId, outcome }
    API->>Svc: simulateSandboxOutcome(tenantId, citizenUserId, input)
    
    alt Outcome: SUCCESS
        Svc->>Sim: Generate HMAC-SHA256 signature for captured event
        Svc->>Hook: Internal Webhook Dispatch (payment.captured)
        Hook->>Svc: handleWebhook('MOCK_GATEWAY', rawBody, headers)
        Svc->>DB: Lock payment_transactions row (FOR UPDATE)
        Svc->>DB: Check payment_events for duplicate event ID
        Svc->>DB: UPDATE payment_transactions SET status = 'SUCCESSFUL', gateway_payment_id
        Svc->>DB: UPDATE bills SET status = 'PAID', amount_paid_minor_units
        Svc->>DB: Post balanced journal entry (Dr 1030 Clearing / Cr 1040 AR)
        Svc-->>API: Status: PROCESSED, Tx: SUCCESSFUL
        API-->>UI: 200 OK (Settled with Receipt Reference)
        UI->>Citizen: Renders "✅ Mock Payment Settled" with receipt reference
    else Outcome: FAILURE / CANCELLED / TIMEOUT
        Svc->>Sim: Generate HMAC-SHA256 signature for failed event
        Svc->>Hook: Internal Webhook Dispatch (payment.failed)
        Hook->>Svc: handleWebhook('MOCK_GATEWAY', rawBody, headers)
        Svc->>DB: UPDATE payment_transactions SET status = 'FAILED', failure_reason
        Note over DB: Bill remains UNPAID. No journal entries posted.
        Svc-->>API: Status: PROCESSED, Tx: FAILED
        API-->>UI: 200 OK (Decline/Cancel/Timeout recorded)
        UI->>Citizen: Renders failure screen with "🔄 Retry Payment (New Order)" button
    else Outcome: DUPLICATE_NOTIFICATION
        Svc->>Hook: Internal Webhook Dispatch with previously delivered event ID
        Hook->>Svc: handleWebhook('MOCK_GATEWAY', rawBody, headers)
        Svc->>DB: Detect duplicate event in payment_events table
        Svc-->>API: Status: DUPLICATE_IGNORED (Bill balance unchanged)
        API-->>UI: 200 OK (Duplicate ignored confirmed)
        UI->>Citizen: Renders "🔁 Duplicate Webhook Callback Processed"
    end
```

---

## 5. Files Changed

1. **`src/types/payment.types.ts`**:
   - Extended `SandboxPaymentOutcome` type definition.
2. **`frontend/src/types/api.types.ts`**:
   - Extended frontend `SandboxPaymentOutcome` type definition.
3. **`src/services/payment-gateway.adapter.ts`**:
   - Added simulation mode introspection methods (`isSimulationMode()`, `getSimulationModeName()`).
   - Exported `LocalSimulationPaymentAdapter`.
4. **`src/api/v1/payment.routes.ts`**:
   - Extended route parameter validation for simulation outcomes.
5. **`src/services/payment.service.ts`**:
   - Implemented `CANCELLED`, `TIMEOUT`, and `DUPLICATE_NOTIFICATION` simulation flows.
   - Preserved `status: 'ALREADY_COMPLETED'` on re-simulating `SUCCESS` for idempotent backward compatibility.
6. **`frontend/src/screens/citizen/CitizenBills.tsx`**:
   - Added prominent **LOCAL SIMULATION — NO MONEY MOVES** badge.
   - Added outcome selector buttons for all 6 outcomes.
   - Added seamless **🔄 Retry Payment** button for failed, cancelled, and timed-out payments.
7. **`tests/payment-lifecycle.test.ts`**:
   - Authored new comprehensive integration test suite covering the entire payment lifecycle (19 test cases).
8. **`docs/phase-9k36a-payment-lifecycle-audit.md`**:
   - Pre-implementation findings and architectural trace report.
9. **`docs/phase-9k36a-payment-lifecycle-implementation-report.md`**:
   - This document.

---

## 6. Known Limitations

1. **Commercial Gateways Not Connected:**
   - Real gateways (e.g. Razorpay, Cashfree, PayU, Stripe) are intentionally disabled. No API credentials or merchant secrets are configured or requested.
2. **Simulated Webhook Transmission:**
   - Webhooks in simulation mode are delivered in-process via internal HMAC signature verification rather than over public internet HTTPS ingress. This guarantees tests run reliably in air-gapped and local development environments without requiring ngrok or tunneling.
3. **Partial Payments Policy:**
   - The platform accepts partial payments if `amountMinorUnits < outstanding`. A bill transitions to `PAID` only when `amount_paid_minor_units >= amount_due_minor_units`.

---

## 7. Next Steps to Connect a Real Commercial Gateway Later

When the municipality selects a commercial payment provider, the following steps will transition from local simulation to live payments:

1. **Implement `PaymentGatewayAdapter` for Provider:**
   - Create `src/services/razorpay.adapter.ts` or `src/services/cashfree.adapter.ts` implementing the `PaymentGatewayAdapter` interface (`createOrder`, `verifyWebhookSignature`, `parseWebhookEvent`, `fetchPaymentDetails`, `processRefund`).
2. **Configure Environment Secrets:**
   - Add environment variables to `.env` (e.g. `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`).
   - Maintain `PAYMENT_DEFAULT_PROVIDER` as a configurable switch.
3. **Enable Webhook Ingress:**
   - Route `POST /api/v1/webhooks/payments/:gateway` through the reverse proxy with HTTPS and IP allowlisting where supported by the provider.
4. **Update Frontend Checkout:**
   - Integrate the provider's standard client-side checkout SDK (e.g. Razorpay Checkout.js) in `frontend/src/screens/citizen/CitizenBills.tsx` when `!isSimulationMode`.
5. **Municipal Statutory Policies Confirmation:**
   - Confirm accounting recognition policy (`REVENUE_RECOGNITION_TIMING = 'ACCRUAL_AT_BILLING'` vs `'CASH_AT_CAPTURE'`) with municipal finance authorities before enabling live collections.

---

**Execution Status:** Stopped as required at Phase 9K.36A for review. No subsequent phases will be initiated automatically.
