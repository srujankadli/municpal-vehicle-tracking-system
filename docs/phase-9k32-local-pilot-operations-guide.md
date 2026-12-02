# Phase 9K.32: Local Pilot Operations Guide
## Smart Municipal Waste Management Platform

**Document Version:** 1.0.0  
**Effective Date:** 2026-10-22  
**Target Environment:** Local Pilot Workstation (Windows 11 / PowerShell, Node.js v22.14+, Embedded PostgreSQL 18)  
**Security Classification:** Municipal Operational Runbook (Pilot & Demonstration Only)  

---

## 1. Overview & Operational Scope

This Operations Guide defines the standard operating procedures (SOP) to prepare, launch, demonstrate, safely operate, and shut down the Smart Municipal Waste Management Platform for controlled internal pilot demonstrations.

> [!IMPORTANT]
> **OPERATIONAL READINESS ONLY:**
> This guide governs controlled local demonstration operations. No production integrations (statutory council resolutions, live payment gateways, production SMS aggregators, AIS-140 hardware telemetry feeds, or distributed Redis clusters) are activated during local pilot operations.

---

## 2. Pre-Launch Procedures

### 2.1 Software Prerequisites

Verify that the operator workstation meets the following runtime software requirements:

| Component | Minimum Version | Verified Version | Verification Command |
| :--- | :--- | :--- | :--- |
| **Operating System** | Windows 10/11 x64, macOS 12+, or Linux x64 | Windows 11 Pro x64 | `[System.Environment]::OSVersion.VersionString` |
| **Shell** | PowerShell 5.1+ or 7+ | PowerShell 5.1 / Core | `$PSVersionTable.PSVersion` |
| **Node.js** | v20.x or higher | v22.14.0 | `node -v` |
| **Package Manager** | npm v10.x or higher | v10.9.2 | `npm -v` |
| **Web Browser** | Chromium-based browser (Chrome, Edge) or Firefox | Google Chrome v145+ | `Get-Item "C:\Program Files\Google\Chrome\Application\chrome.exe"` |
| **Embedded Database** | PostgreSQL 18.x via `@embedded-postgres` | 18.4.0-beta.17 | Automatically managed via `dev-server.ts` |

### 2.2 Environment Configuration File Verification

The platform configuration is driven by the root `.env` file. Ensure `.env` exists by copying `.env.example`:

```powershell
# Copy template if .env does not already exist
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
}
```

Verify the presence of essential non-secret configuration variables in `.env`:

```ini
# Core Application Configuration
NODE_ENV=development
PORT=3000
FRONTEND_URL=http://localhost:5173

# Local Embedded Database Configuration (Port 5432)
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=waste_management_dev

# Mandatory Invariant Pilot Policy Flags
TAX_POLICY_CONFIRMED=false
ACCOUNTING_POLICY_CONFIRMED=false
DATA_RETENTION_CONFIRMED=false
DOORSTEP_CASH_ENABLED=false
PAYMENT_DEFAULT_PROVIDER=MOCK_GATEWAY
RATE_LIMIT_STORE=memory
```

> [!WARNING]
> **CREDENTIAL INTEGRITY:**
> Never paste production database credentials, real payment gateway API keys, or live SMS gateway tokens into `.env`. The platform automatically enforces fail-closed execution if statutory policy flags are toggled without qualified legal/CFO resolution.

### 2.3 Port Availability Checks

The platform requires three local TCP ports:
- **Port 5432**: PostgreSQL Database
- **Port 3000**: Express HTTP Backend API
- **Port 5173**: Vite / React Frontend SPA

Run the following non-destructive PowerShell command to confirm these ports are not blocked by lingering processes:

```powershell
Get-NetTCPConnection -LocalPort 3000, 5173, 5432 -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, State, OwningProcess
```

- If no output is returned, all three ports are free.
- If a port is occupied by an unexpected process, terminate that process or resolve the conflict as described in [Section 6.4](#64-startup-failure-troubleshooting).

### 2.4 Database & Migration Readiness

The platform utilizes a tripartite role structure (`waste_app_user`, `waste_migration_user`, `waste_dba_admin`) with Row-Level Security (RLS) and advisory locking.

When using `npm run dev:backend`, the server automatically:
1. Detects port 5432. If free, launches embedded PostgreSQL 18 in `.tmp_dev_pg_5432`.
2. Bootstraps tripartite database roles via `src/db/bootstrap.ts`.
3. Runs all 12 forward schema migrations sequentially (`001` through `012`) using advisory lock `987654321`.
4. Seeds synthetic demonstration data (`src/db/seed.ts`).

---

## 3. Platform Startup Procedures

Starting the local platform requires two terminal sessions.

### 3.1 Terminal 1: Backend API Launch

Open PowerShell in the project root directory (`D:\project`) and execute:

```powershell
npm run dev:backend
```

**Expected Startup Output:**
```text
[DEV_SERVER] Starting local embedded PostgreSQL 18 on port 5432...
[DEV_SERVER] Embedded PostgreSQL running on port 5432.
[DEV_SERVER] Bootstrapping database roles and schema...
[DEV_SERVER] Running all forward database migrations...
[DEV_SERVER] Seeding synthetic municipal demo datasets...
[DEV_SERVER] Initializing Express HTTP application...
========================================================================
Smart Municipal Waste Management Backend LIVE on http://localhost:3000
Health endpoint: http://localhost:3000/health
API v1 Base:     http://localhost:3000/api/v1
========================================================================
```

### 3.2 Terminal 2: Frontend Client Launch

Open a second PowerShell terminal in the project root directory and execute:

```powershell
npm run frontend:dev
```

**Expected Startup Output:**
```text
  VITE v8.3.4  ready in 218 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

### 3.3 Endpoint Health & Readiness Verification

Once both processes are running, verify backend liveness and database connection readiness:

#### Check 1: Liveness Probe (`GET /health`)
```powershell
Invoke-RestMethod -Uri "http://localhost:3000/health" -Method Get | ConvertTo-Json
```
**Expected Response (HTTP 200 OK):**
```json
{
  "status": "UP",
  "environment": "development",
  "policies": {
    "taxPolicyConfirmed": false,
    "accountingPolicyConfirmed": false,
    "dataRetentionConfirmed": false,
    "propertyIdStrategy": "PLATFORM_GENERATED",
    "doorstepCashEnabled": false
  }
}
```

#### Check 2: Database Readiness Probe (`GET /ready`)
```powershell
Invoke-RestMethod -Uri "http://localhost:3000/ready" -Method Get | ConvertTo-Json
```
**Expected Response (HTTP 200 OK):**
```json
{
  "status": "READY",
  "database": "CONNECTED"
}
```

#### Check 3: Public Municipal Discovery (`GET /api/v1/municipalities`)
```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/municipalities" -Method Get | ConvertTo-Json -Depth 3
```
**Expected Response:** Lists active tenants:
- `verdant-hills` (Verdant Hills Municipal Council)
- `oceanfront-np` (Oceanfront Nagar Panchayat)

#### Check 4: Frontend-to-Backend Connectivity
Open `http://localhost:5173/` in Google Chrome or Microsoft Edge.
- Confirm the header displays the Municipal Tenant selector populated with `Verdant Hills Municipal Council`.
- Confirm the orange simulation disclaimer banner is clearly visible across the top of the interface:
  > `⚡ PILOT SIMULATION MODE — No real financial transactions take place. All payments and gateway callbacks are simulated.`

---

## 4. Pilot Demonstration Personas & Access

### 4.1 Verified Demonstration Personas

The platform includes pre-seeded, role-segregated synthetic test personas.

| Persona Name | Registered Mobile | Tenant Organization | Assigned Role | Primary Demonstration Capabilities |
| :--- | :--- | :--- | :--- | :--- |
| **Aarav Sharma** | `+919876543210` | Verdant Hills Municipal Council | `MUNICIPAL_ADMIN` | Municipal Operations Overview, Driver Directory & Shift Assignment, Weekly Collection Timetable Management, Supervisor Stop Reviews, Chart of Accounts & General Ledger. |
| **Vikram Singh** | `+919876543211` | Verdant Hills Municipal Council | `FIELD_SUPERVISOR` | Fleet Tracking, Driver Collection Stop Review & Audits, Grievance Triage. *(Blocked from General Ledger & Financials).* |
| **Ramesh Kumar** | `+919876543212` | Verdant Hills Municipal Council | `COLLECTION_STAFF` / `DRIVER` | Driver Portal, Assigned Collection Stops, Collection Stop Outcome Recording. *(Blocked from Financials & Fleet Tracking).* |
| **Sunita Patel** | `+919876543213` | Verdant Hills Municipal Council | `CITIZEN` | Citizen Portal, Registered Premises, Monthly Sanitation Assessments, Sandbox Payment Simulation, Grievance Submission, Collection Timetable. |
| **Ananya Roy** | `+919876543214` | Oceanfront Nagar Panchayat | `CITIZEN` | Oceanfront Citizen Portal. Demonstrates strict multi-tenant Row-Level Security isolation. |

### 4.2 Operator Authentication Instructions

1. Navigate to `http://localhost:5173/` in the browser.
2. If unauthenticated, the application displays the **Login Screen**.
3. Select the appropriate **Municipal Tenant** from the dropdown menu (e.g. `Verdant Hills Municipal Council`).
4. Enter the persona's registered **Mobile Number** (e.g. `+919876543213`).
5. For demonstration convenience, development builds render quick-fill **Demo Persona Buttons** directly on the login card. Clicking a demo button automatically populates the verified test credentials.
6. Authorized operators may also retrieve credentials from the local seed script `src/db/seed.ts` or runbook documentation. Passwords are never committed to public logs or exported outside the local development workstation.
7. Upon successful login, the application sets an in-memory session token (`sessionStorage`) and routes the user to their role-specific dashboard.

---

## 5. Standard Demonstration Walkthrough (Read-Only & Safe Sequences)

Follow this structured, repeatable walkthrough for stakeholder demonstrations.

```mermaid
sequenceDiagram
    autonumber
    actor Demo as Pilot Coordinator
    participant UI as Vite Frontend (:5173)
    participant API as Express API (:3000)
    participant DB as PostgreSQL 18 (:5432)

    Note over Demo,DB: Phase 1: Public Discovery & Login
    Demo->>UI: Open http://localhost:5173/
    UI->>API: GET /api/v1/municipalities
    API-->>UI: Return Verdant Hills & Oceanfront NP
    Demo->>UI: Select Sunita Patel (Citizen) & Click Login
    UI->>API: POST /api/v1/auth/login
    API-->>UI: Issue JWT (Role: CITIZEN, Tenant: verdant-hills)

    Note over Demo,DB: Phase 2: Citizen Dashboard & Services
    UI->>API: GET /api/v1/properties & GET /api/v1/payments/bills
    API->>DB: Query RLS-isolated citizen records
    DB-->>API: Return registered premises & billing assessments
    API-->>UI: Render properties, bills, and collection timetable

    Note over Demo,DB: Phase 3: Driver Portal & Stop Outcomes
    Demo->>UI: Switch persona to Ramesh Kumar (Driver)
    UI->>API: POST /api/v1/auth/login
    API-->>UI: Issue JWT (Role: COLLECTION_STAFF)
    UI->>API: GET /api/v1/driver/me/profile & GET /api/v1/driver-stops
    API-->>UI: Render assigned collection stops

    Note over Demo,DB: Phase 4: Municipal Admin Overview & Audit
    Demo->>UI: Switch persona to Aarav Sharma (Municipal Admin)
    UI->>API: POST /api/v1/auth/login
    API-->>UI: Issue JWT (Role: MUNICIPAL_ADMIN)
    UI->>API: GET /api/v1/drivers & GET /api/v1/accounting/trial-balance
    API-->>UI: Render operations metrics, driver directory, and general ledger
```

### Step 1: Public Discovery & Role Sign-in
- **URL:** `http://localhost:5173/`
- **Action:** Point out the public municipality discovery dropdown. Note that unauthenticated visitors cannot access tenant data.
- **Role Guard Demonstration:** Select `Sunita Patel` and sign in. Notice that administrative navigation items (`Driver Directory`, `Ledger`, `Fleet Tracking`) are not rendered in the navigation bar.

### Step 2: Citizen Portal (Properties, Bills & Timetables)
- **Navigation:** Click **My Properties**.
  - Review the registered residential property.
  - Show the billing history showing prior monthly assessments.
- **Navigation:** Click **Collection Timetable**.
  - Show the weekly waste collection schedule for Ward 1 / Green Valley locality (Wet Waste, Dry Waste, Hazardous Waste days).
- **Navigation:** Click **Grievance Redressal**.
  - Show the grievance history showing submitted or triaged service complaints with formatted ticket numbers (`CMP-2026-XXXXX`).

### Step 3: Driver Portal (Assignments & Stop Outcomes)
- **Action:** Sign out from Citizen portal and sign in as `Ramesh Kumar` (`+919876543212`).
- **Navigation:** Click **Driver Portal**.
  - Review the assigned vehicle (`KA-01-EA-1001`) and assigned route locality.
  - Review the scheduled stop list displaying premises along the collection route.
  - Point out that Drivers have no access to citizen billing, accounting, or supervisor reviews.
  - *(Demonstration Boundary)*: Review existing logged stops. Do not record arbitrary new stops during a read-only demonstration.

### Step 4: Municipal Administrator (Workforce, Schedules & General Ledger)
- **Action:** Sign out and sign in as `Aarav Sharma` (`+919876543210`).
- **Navigation:** Click **Driver Workforce**.
  - Show the driver workforce directory.
  - Point out that driver mobile numbers and personal email addresses are automatically masked (e.g. `+91 98*** ***12`, `r***r@municipal.gov.in`) for privacy protection.
- **Navigation:** Click **Collection Schedules**.
  - Show the municipal weekly collection timetable manager. Explain that time-overlap prevention triggers prevent conflicting collection windows.
- **Navigation:** Click **General Ledger & Accounts**.
  - Display the double-entry Chart of Accounts (`1010` Cash, `1030` Gateway Clearing, `4010` Sanitation User Fees).
  - Show that Total Debits strictly equal Total Credits.

### Step 5: Payment Sandbox Demonstration
- **Action:** Return to `Sunita Patel` (Citizen) and navigate to **My Bills**.
- **Demonstration Script for Stakeholders:**
  1. Highlight the clear disclaimer banner: `⚡ PILOT SIMULATION MODE — No real financial transactions take place.`
  2. Point out that the payment gateway is configured as `MOCK_GATEWAY`.
  3. When demonstrating payment, show the sandbox outcome simulator (`/api/v1/payments/sandbox/simulate-outcome`). Explain to stakeholders that no credit card, debit card, or UPI PIN is ever requested, and clearing entries post strictly to internal clearing account `1030`.

### Step 6: Simulation Boundaries Explanation
Explicitly state to observers:
- **SMS / OTP Service:** Statutory OTP challenge codes are simulated in server console logs; no commercial SMS aggregator (CDAC/Gupshup) is invoked.
- **Vehicle GPS Telemetry:** Vehicle locations on map views represent simulated demonstration points; no physical AIS-140 vehicle trackers are currently transmitting live packets.

---

## 6. Safety Boundaries & Guardrails

The following safety boundaries are permanently enforced in the platform:

```mermaid
graph LR
    subgraph Operational Invariants
        A[Pilot Invariants] --> B[Mock Payment Gateway Only]
        A --> C[Unconfirmed Tax & Accounting Flags]
        A --> D[Doorstep Cash Hard-Blocked HTTP 403]
        A --> E[No Hardware AIS-140 Integration]
        A --> F[No Live SMS/OTP Delivery]
        A --> G[Active-DB Overwrite Halt Guard]
        A --> H[In-Memory Rate Limiting Default]
    end
```

1. **Mock Payment Gateway Only:** All payment initiation routes target `MOCK_GATEWAY`. Real banking rails (Razorpay, PayU, SBI ePay) are deactivated.
2. **Unconfirmed Statutory Policies:**
   - `TAX_POLICY_CONFIRMED=false`: Prevents speculative GST tax calculation.
   - `ACCOUNTING_POLICY_CONFIRMED=false`: Prevents premature fee revenue amortization without municipal CFO sign-off.
   - `DATA_RETENTION_CONFIRMED=false`: Retains records under engineering provisional rules pending council resolution.
3. **Disabled Doorstep Cash:** `DOORSTEP_CASH_ENABLED=false` returns HTTP 403 `FEATURE_DISABLED` if any driver attempts cash collection.
4. **Simulated GPS Feeds:** Real TCP/MQTT hardware listeners are inactive; `telemetry.gpsSimulatorActive=false`.
5. **Simulated OTP:** Statutory challenge OTPs are mock-logged to server stdout.
6. **Active Database Overwrite Halt:** Backup restore scripts refuse to overwrite `waste_management_dev` unless explicitly bypassed with `-ForceDestructiveOverwrite`.
7. **Single-Instance Rate Limiting:** Uses in-memory sliding windows. Multi-instance scaling requires activating the Redis store.

---

## 7. Shutdown, Backup & Recovery Procedures

### 7.1 Safe Shutdown Procedure

To cleanly stop the local application processes without data corruption:

1. **Stop Frontend Server (Terminal 2):**
   - Press `Ctrl + C` in the Vite terminal or press `q`.
2. **Stop Backend & Embedded Database (Terminal 1):**
   - Press `Ctrl + C` in the `dev-server.ts` terminal.
   - The server catches `SIGINT`/`SIGTERM`, closes active HTTP connections, releases PostgreSQL connection pools, and stops the embedded PostgreSQL daemon.
3. **Confirm Processes Have Terminated:**
   Execute in PowerShell:
   ```powershell
   Get-NetTCPConnection -LocalPort 3000, 5173, 5432 -ErrorAction SilentlyContinue
   ```
   If no entries are returned, all services are cleanly stopped.

### 7.2 Database Backup Procedure (PowerShell)

Create a point-in-time PostgreSQL custom-format backup archive before major demonstration sessions:

```powershell
# Set DBA credentials in session (passwords are never passed via CLI arguments)
$env:DB_ADMIN_USER = "waste_dba_admin"
$env:DB_ADMIN_PASSWORD = "local_dba_password_placeholder"

# Execute native PowerShell backup script
powershell -ExecutionPolicy Bypass -File scripts/db-backup.ps1 -DbName waste_management_dev
```

- Generates a timestamped `.pgdump` archive in `backups/` (e.g. `backups/waste_management_dev_20261022_120000Z.pgdump`).
- Automatically computes and writes an accompanying SHA-256 checksum file (`.pgdump.sha256`).
- Employs an atomic directory lock (`.backup_waste_management_dev.lock`) to prevent concurrent process collisions.

### 7.3 Non-Destructive Integrity Verification

To verify backup file integrity without modifying any database:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/db-restore.ps1 -BackupFile backups/<backup_file>.pgdump -VerifyOnly
```

### 7.4 Safe Recovery & Pre-Flight Restore Verification

> [!CAUTION]
> **ACTIVE DATABASE PROTECTION:**
> Never run restore against the active application database (`waste_management_dev`). The restore script enforces an automated `[SAFETY_HALT]` to protect live pilot records.

To verify disaster recovery readiness, restore into a **disposable verification database**:

```powershell
$env:DB_ADMIN_USER = "waste_dba_admin"
$env:DB_ADMIN_PASSWORD = "local_dba_password_placeholder"

# Restores additively into an isolated verification database
powershell -ExecutionPolicy Bypass -File scripts/db-restore.ps1 -BackupFile backups/<backup_file>.pgdump -TargetDb waste_restore_verify_01 -Force
```

### 7.5 Startup Failure Troubleshooting

| Symptom | Root Cause | Resolution Command |
| :--- | :--- | :--- |
| **Port 5432 occupied (`EADDRINUSE`)** | An external PostgreSQL instance or previous dev server is running. | Stop the external service or check port: `Get-NetTCPConnection -LocalPort 5432` |
| **Lingering `.tmp_dev_pg_5432` lock** | Development process was terminated via Task Manager or crashed. | Run cleanup: <br>`Get-Process -Name postgres -ErrorAction SilentlyContinue \| Stop-Process -Force`<br>`Remove-Item -Recurse -Force .tmp_dev_pg_5432 -ErrorAction SilentlyContinue` |
| **Port 3000 or 5173 occupied** | Previous Node or Vite instance still bound to port. | Identify and kill PID: <br>`$c = Get-NetTCPConnection -LocalPort 3000, 5173 -ErrorAction SilentlyContinue`<br>`if ($c) { Stop-Process -Id $c.OwningProcess -Force }` |
| **Missing `pg_dump` on PATH** | Machine lacks PostgreSQL client tools on system PATH. | Standard development runs with embedded Postgres. For CLI backups outside tests, install PostgreSQL Windows tools or add client directory to PATH. |

---

**Guide Finalized.** Verified against platform repository state on 2026-10-22.
