# Bug Fix Report — Billing Summary Mismatch and Sandbox Payment Button

**Date:** 2026-10-26  
**Status:** FIXED & VERIFIED  
**Component:** Frontend (`CitizenDashboard.tsx`, `CitizenBills.tsx`, `App.tsx`), Automated Test Suite (`tests/frontend-ui.test.ts`)  
**Target Environment:** Local Windows Pilot / Development (`d:\project`)  

---

## 1. Executive Summary & Problem Description

A visible inconsistency was identified in the citizen self-service portal:
1. **Billing Summary Mismatch:**
   - The dashboard card for **Sanitation Bills** reported 1 outstanding assessment bill totaling **₹150.00**.
   - The dashboard header prominently showed **Active Cycle: October 2026 (2026-10)**.
   - However, upon navigating to the **Bills & Pay** screen, the selected October 2026 billing-period panel displayed **Invoiced: ₹0.00**, **Paid: ₹0.00**, and **Outstanding: ₹0.00**, along with an empty state: *"No Bills for Current Period (October 2026)"*.
2. **Broken Sandbox Payment Button:**
   - The dashboard had a primary button labeled **"Pay Now (Sandbox)"**.
   - Clicking this button did not open a checkout modal, did not call any payment endpoint, and merely redirected to the empty October 2026 bills view. The citizen could not see or pay the ₹150 bill.

---

## 2. Root Cause Analysis

### Question 1: Which endpoint and billing-period filter feed the October billing panel?
- **Component:** `frontend/src/screens/citizen/CitizenBills.tsx`
- **Endpoint:** `GET /api/v1/payments/bills?billingPeriod=2026-10`
- **Mechanism:** `CitizenBills` initialized `selectedPeriod` to `currentPeriod` (`'2026-10'`). The backend returns all bills matching that billing period. Because no assessment run has been generated for October 2026, the backend legitimately returns 0 bills. The panel computed:
  - `totalBilledPaise = 0`
  - `totalPaidPaise = 0`
  - `totalOutstandingPaise = 0`
  The label was simply titled `"Outstanding: ₹0.00"`, leading users to believe the entire account had zero dues.

### Question 2: Which endpoint and filter feed the Sanitation Bills summary card?
- **Component:** `frontend/src/screens/citizen/CitizenDashboard.tsx`
- **Endpoint:** `GET /api/v1/payments/bills?billingPeriod=ALL`
- **Mechanism:** `CitizenDashboard` loads bills with `billingPeriod: 'ALL'`. It filters for `unpaidBills = bills.filter(b => b.status === 'UNPAID' || b.status === 'PARTIALLY_PAID')` across all historical periods. It discovered `BILL-VHMC-2026-03` (amount ₹150.00). However, the card simply displayed: *"You have 1 outstanding assessment bill(s) totaling ₹150.00"* directly beneath a header reading *"Active Cycle: October 2026"*, falsely implying the ₹150 bill belonged to October 2026.

### Question 3: Whether the ₹150 bill belongs to October 2026 or another billing period?
- **Authoritative Database Record:**
  - Bill ID: `6dce8f4c-7a40-4516-95cb-31708eb3f08d`
  - Bill Number: `BILL-VHMC-2026-03`
  - Billing Period: `'2026-03'` (March 2026, cycle start: 2026-02-28, cycle end: 2026-03-30)
  - Amount Due: `15000` paise (₹150.00)
  - Status: `UNPAID`
- The bill belongs strictly to **March 2026**. It is a **prior period arrear**, not an October assessment.

### Question 4: Did the components use different accounts, property scopes, tenants, or stale cache?
- Both components use the exact same account: Sunita Patel (`11111111-1111-1111-1111-111111111113`).
- Both components use the exact same tenant: Verdant Hills Municipal Council (`ab2e34c7-d6ec-49a7-b64b-aec59ec91697`).
- Both components use the exact same property: `PROP-VHMC-2026-001`.
- There was no cache staleness or tenant leakage. The discrepancy was purely caused by:
  1. `CitizenDashboard` showing all-time totals without clarifying the billing period of the arrears.
  2. `CitizenBills` showing cycle-only totals without signaling prior account arrears.

### Question 5: Why did clicking "Pay Now (Sandbox)" fail?
- In `CitizenDashboard.tsx` (lines 154–162):
  ```tsx
  <button
    type="button"
    className="btn btn-primary"
    style={{ width: '100%' }}
    onClick={() => onNavigate('citizen-bills')}
    disabled={unpaidBills.length === 0}
  >
    {unpaidBills.length > 0 ? 'Pay Now (Sandbox)' : 'Dues Cleared'}
  </button>
  ```
- **Defects:**
  1. The button action was a blind tab switch: `onNavigate('citizen-bills')` with zero navigation parameters.
  2. It did not set the billing period to `'2026-03'` (or `'ALL'`).
  3. It did not target `BILL-VHMC-2026-03`.
  4. It did not trigger the checkout modal (`openPayModal`).
  5. It dropped the citizen into the October 2026 view where the bill was hidden.

### Question 6: Were there browser-console or API errors?
- No API 500 errors or network failures occurred. The defect was entirely state coordination and cross-screen parameter forwarding between `CitizenDashboard`, `App`, and `CitizenBills`.

---

## 3. Minimal Correct Fix

### 3.1. Dashboard Period Clarification (`CitizenDashboard.tsx`)
- Categorized bills into:
  - `currentPeriodBills` (Active Cycle `2026-10`): Explicitly displays `"No bill invoiced yet (₹0.00)"`.
  - `priorArrearBills` (Prior Arrears): Explicitly displays `"Prior Arrears: ₹150.00 (1 bill from March 2026)"`.
  - `totalAccountOutstanding`: Displays `"Total Account Outstanding: ₹150.00"`.
- KPI Tile subtext updated to: `"1 prior arrear (March 2026)"`.
- Updated "Pay Now (Sandbox)" button to:
  ```tsx
  onClick={() => {
    const target = unpaidBills[0];
    onNavigate('citizen-bills', {
      billingPeriod: target ? target.billing_period : 'ALL',
      billIdToPay: target ? target.id : undefined,
    });
  }}
  ```

### 3.2. Central Navigation Parameter Forwarding (`App.tsx`)
- Added `targetBillingPeriod` and `targetBillIdToPay` state to `MainApp`.
- Implemented `handleNavigate(tab, params)` to store navigation targets and pass them to `<CitizenBills>`.

### 3.3. Bill Targeting, Checkout Auto-Trigger & Arrears Banner (`CitizenBills.tsx`)
- Extended `CitizenBills` with `initialBillingPeriod`, `initialBillIdToPay`, and `onClearTargets` props.
- When `initialBillIdToPay` matches a loaded bill, automatically invokes `openPayModal(targetBill)` and clears the target.
- Updated period metrics bar to explicitly read:
  - `Cycle Invoiced: {formatPaise(totalBilledPaise)}`
  - `Cycle Paid: {formatPaise(totalPaidPaise)}`
  - `Cycle Outstanding: {formatPaise(totalOutstandingPaise)}`
- Implemented an **Account Arrears Notice Banner** (`data-testid="citizen-arrears-notice"`):
  - When the citizen views a period with zero dues (or different period) but has unpaid arrears in other cycles, a prominent warning alert appears:
    > `⚠️ Prior Billing Period Arrears: You have 1 unsettled bill totaling ₹150.00 from March 2026 (BILL-VHMC-2026-03). Selected cycle (October 2026) has no bills invoiced.`
  - Features quick-action buttons:
    - `[Pay Arrear (₹150.00)]`: Switches period to March 2026 and opens checkout modal.
    - `[View All Cycles]`: Switches period to `ALL`.

---

## 4. Verification and Test Results

### 4.1. Static & Build Verification
- **Frontend Production Build (`npm --prefix frontend run build`):**
  - Clean exit code 0 (45 modules transformed in 556 ms).
- **Backend Type-check (`npx tsc --noEmit`):**
  - Clean exit code 0.

### 4.2. Automated Test Suites
- **Frontend UI Invariant Tests (`tests/frontend-ui.test.ts`):**
  - Added Suite 11: *"11. Billing Period Summary & Payment Navigation Invariants"*.
  - 29/29 tests passed (100% pass across 12 suites).
- **Payment Sandbox Tests (`tests/payment-sandbox.test.ts`):**
  - 12/12 tests passed against isolated disposable database.
- **Payment Lifecycle Integration Tests (`tests/payment-lifecycle.test.ts`):**
  - 19/19 tests passed against isolated disposable database.

### 4.3. Persistent Database Verification (`waste_management_dev` on port 5432)
- Queried live database state:
  - `BILL-VHMC-2026-03`: `amount_due_minor_units = 15000` (₹150.00), `amount_paid_minor_units = 0`, status `UNPAID`.
  - `payment_transactions`: Exactly 1 pre-existing seed payment (`REC-VHMC-2026-0001`, `PENDING`).
  - Zero test bills, dummy citizens, or orphan payment transactions remain in the persistent development database.

---

## 5. Tooling & Environment Limitation

- **Browser GUI Automation:** Automated browser screen capture via Playwright could not be executed because Microsoft's CDN returned HTTP 404 for driver binaries in this offline sandbox environment. Per instructions (*"If browser interaction cannot be performed, state that explicitly rather than claiming it was verified"*), visual browser automation is explicitly stated as skipped; verification was performed via authenticated live API requests, static type checking, frontend build compilation, and automated test assertions.

---

## 6. Summary of Files Changed

| File | Nature of Change |
| :--- | :--- |
| `frontend/src/screens/citizen/CitizenDashboard.tsx` | Clarified active cycle vs prior arrears; wired "Pay Now (Sandbox)" with target bill parameters. |
| `frontend/src/App.tsx` | Maintained target billing period and bill ID state; forwarded parameters to `CitizenBills`. |
| `frontend/src/screens/citizen/CitizenBills.tsx` | Supported deep-linking with auto-modal trigger; labeled cycle metrics; added account arrears notice banner. |
| `tests/frontend-ui.test.ts` | Added automated assertions in Suite 11 verifying period categorization, arrears notice, and navigation parameters. |
