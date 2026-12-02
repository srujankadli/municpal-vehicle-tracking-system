# Local Launch Runbook — Smart Municipal Waste Management Platform

This runbook provides verified, step-by-step instructions to initialize, run, test, and troubleshoot the Smart Municipal Waste Management Platform locally for demonstration and development purposes.

---

## 1. Prerequisites & Required Local Services

### Runtime Environment
- **Node.js**: v20.x or higher (LTS recommended)
- **Package Manager**: npm v10.x or higher
- **Operating System**: Windows (PowerShell/cmd), macOS, or Linux
- **Local Ports Required**:
  - `3000`: Express API backend
  - `5173`: Vite / React frontend
  - `5432`: PostgreSQL (automatically managed via `@embedded-postgres` if no external database is active)

### Required vs. Optional Dependencies
| Service | Requirement Level | Local Strategy |
| :--- | :--- | :--- |
| **PostgreSQL 18** | **Required** | Handled automatically by `npm run dev:backend` using embedded PostgreSQL binary (`@embedded-postgres/windows-x64`). No external database installation is required. Alternatively, an external PostgreSQL instance on port 5432 can be used by setting `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_ADMIN_USER`, and `DB_ADMIN_PASSWORD`. |
| **Redis** | **Optional** | The system defaults to high-performance in-memory sliding-window rate limiting (`RATE_LIMIT_STORE='memory'`). An external Redis server is **NOT** required for local development or demonstration. Redis TCP integration can optionally be activated via `RATE_LIMIT_STORE='redis'` and `REDIS_URL`. |
| **Payment Gateway** | **Simulated** | Real banking and UPI gateways are deactivated. Invariant `PAYMENT_DEFAULT_PROVIDER='MOCK_GATEWAY'` is enforced. The platform uses local HMAC-signed webhook simulation (`/api/v1/payments/sandbox/simulate-outcome`). |
| **SMS / OTP Service** | **Simulated** | Live SMS delivery is deactivated. In development mode, statutory challenge OTPs are accessible in server logs or default demo bypass is active. |

---

## 2. Environment Configuration

### Setup Instructions
1. Copy the example configuration template to `.env` in the project root:
   ```powershell
   Copy-Item .env.example .env
   ```
2. The default `.env.example` provides safe, local-only defaults suitable for local development.

### Key Environment Variables & Flags
```ini
# Application Environment
NODE_ENV=development
PORT=3000
FRONTEND_URL=http://localhost:5173

# Database Connection (Embedded Postgres Defaults)
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=waste_management_dev
DB_ADMIN_USER=postgres
DB_ADMIN_PASSWORD=password
DB_APP_USER=waste_app_user
DB_APP_PASSWORD=app_local_dev_secret_only

# Rate Limiting (Default: memory for standalone local launch)
RATE_LIMIT_STORE=memory

# Invariant Policy Flags (MUST REMAIN FALSE FOR PILOT)
TAX_POLICY_CONFIRMED=false
ACCOUNTING_POLICY_CONFIRMED=false
DATA_RETENTION_CONFIRMED=false
DOORSTEP_CASH_ENABLED=false
PAYMENT_DEFAULT_PROVIDER=MOCK_GATEWAY
```

> [!IMPORTANT]
> Never commit real production secrets, gateway API keys, or live credentials to `.env`. The local platform enforces fail-closed checks if statutory policy flags are prematurely toggled to `true`.

---

## 3. Database Initialization, Migrations & Demo Seed Data

The local startup runner (`npm run dev:backend`) automatically handles database bootstrapping, migrations, and demo data seeding on launch. If you wish to inspect or run these steps manually, the documented commands are:

### Automatic One-Step Initialization
When running `npm run dev:backend`, the server script:
1. Detects whether port 5432 is open. If not, spins up embedded PostgreSQL 18 in `.tmp_dev_pg_5432`.
2. Connects as superuser and runs database role bootstrap (`src/db/bootstrap.ts`), creating:
   - `waste_app_user` (unprivileged runtime role subject to RLS)
   - `waste_migration_user` (DDL migration runner)
   - `waste_dba_admin` (administrative role)
3. Executes all 12 forward migrations (`001` through `012`) in sequential order with advisory locking (`MIGRATION_ADVISORY_LOCK_ID = 987654321`).
4. Seeds synthetic demonstration data (`src/db/seed.ts`), including:
   - 2 Municipal Tenants: Verdant Hills Municipal Council (`verdant-hills`) and Oceanfront Nagar Panchayat (`oceanfront-np`).
   - Wards, localities, properties, vehicles, tracking devices, and standard Chart of Accounts.
   - Demo personas with pre-configured role memberships.

### Manual Verification Commands (Optional)
```powershell
# Run database bootstrap directly (requires running Postgres)
npx tsx src/db/bootstrap.ts

# Run migrations directly
npx tsx src/db/migrate.ts

# Run demo seeding directly
npx tsx src/db/seed.ts
```

---

## 4. Starting the Application

Local launch requires two terminal sessions: one for the backend API and one for the frontend client.

### Terminal 1: Start Backend API
```powershell
npm run dev:backend
```
Expected output:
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

### Terminal 2: Start Frontend Application
```powershell
npm run frontend:dev
```
Expected output:
```text
  VITE v8.3.4  ready in 218 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

---

## 5. Verified Endpoints & Health Checks

| Endpoint | Method | Expected Status | Purpose |
| :--- | :--- | :--- | :--- |
| `http://localhost:3000/health` | `GET` | `200 OK` | Liveness check exposing system status and non-negotiable pilot policy flags (`doorstepCashEnabled: false`, `taxPolicyConfirmed: false`, `accountingPolicyConfirmed: false`). |
| `http://localhost:3000/ready` | `GET` | `200 OK` | Database readiness check verifying live connection pool response within a 2000ms bounded timeout. |
| `http://localhost:3000/api/v1/municipalities` | `GET` | `200 OK` | Public discovery of active municipal tenants, wards, and service localities. |
| `http://localhost:5173/` | `GET` | `200 OK` | Frontend Single-Page Application (SPA) user interface. |

---

## 6. Synthetic Demo Accounts for Demonstration

The platform comes pre-seeded with synthetic demonstration personas for role-based testing. In development mode, the standard development password for all seeded accounts is:
`DemoPass@2026!`

| Persona Name | Mobile Number | Municipal Tenant | Primary Role | Accessible Portals & Features |
| :--- | :--- | :--- | :--- | :--- |
| **Aarav Sharma** | `+919876543210` | Verdant Hills Municipal Council | `MUNICIPAL_ADMIN` | Municipal Overview, Fleet Tracking, Property Register, Schedule Management, Complaint Triage, General Ledger & Chart of Accounts. |
| **Vikram Singh** | `+919876543211` | Verdant Hills Municipal Council | `FIELD_SUPERVISOR` | Fleet Tracking, Driver Collection Stop Review & Audits, Complaint Assignment. (Blocked from General Ledger & Financials). |
| **Ramesh Kumar** | `+919876543212` | Verdant Hills Municipal Council | `COLLECTION_STAFF` / `DRIVER` | Driver Portal, Assigned Collection Stops, Stop Outcome Recording. (Blocked from Financials & Fleet Tracking). |
| **Sunita Patel** | `+919876543213` | Verdant Hills Municipal Council | `CITIZEN` | Citizen Portal, Registered Properties, Monthly Sanitation Bills, Sandbox Payment Simulation, Service Complaints, Collection Timetable. |
| **Ananya Roy** | `+919876543214` | Oceanfront Nagar Panchayat | `CITIZEN` | Oceanfront Citizen Portal, Cross-Tenant Isolation Validation. |

---

## 7. Verification & Automated Test Commands

### Run Comprehensive Live Verification (Against Running Dev Servers)
With `npm run dev:backend` and `npm run frontend:dev` running:
```powershell
npx tsx tests/phase-9k26-live-verification.ts
```
*Validates 24 live end-to-end scenarios covering health, authentication, citizen billing, complaints, schedules, driver stop logging, supervisor review, sandbox payment settlement, and role boundary restrictions.*

### Run Core Unit & Integration Test Suites
```powershell
# Frontend UI unit tests and role-guard tests
npx tsx --test tests/frontend-ui.test.ts tests/stop-logging-ui.test.ts tests/schedule-ui.test.ts tests/complaint-ui.test.ts

# Backend API integration test suites
npx tsx --test tests/complaint-api.test.ts
npx tsx --test tests/schedule-api.test.ts
npx tsx --test tests/stop-logging-api.test.ts
npx tsx --test tests/payment-sandbox.test.ts
npx tsx --test tests/rate-limiter.test.ts
npx tsx --test tests/security-audit.test.ts
npx tsx --test tests/vehicle-tracking.test.ts
```

### Run TypeScript Compilation & Production Build Checks
```powershell
# Backend & shared TypeScript check
npx tsc --noEmit

# Frontend production bundle build
npm run frontend:build
```

---

## 8. Database Backup & Restore Operations (Windows PowerShell)

The platform provides native PowerShell scripts for PostgreSQL custom-format (`.pgdump`) database backup and recovery operations with automated SHA-256 cryptographic checksums.

### Prerequisites
- **PostgreSQL Client Utilities**: `pg_dump.exe` and `pg_restore.exe` must be accessible on your system `PATH` (typically installed via PostgreSQL Windows installer at `C:\Program Files\PostgreSQL\<version>\bin`).
- **Tripartite DBA Role**: Administrative operations require `waste_dba_admin` credentials configured via environment variables.

### 8.1 Create Database Backup
```powershell
# Set credentials in session (passwords are never passed via CLI arguments)
$env:DB_ADMIN_USER = "waste_dba_admin"
$env:DB_ADMIN_PASSWORD = "local_dba_password_placeholder"

# Execute native backup script
powershell -ExecutionPolicy Bypass -File scripts/db-backup.ps1 -DbName waste_management_dev
```
- Creates a timestamped `.pgdump` archive in `backups/` (e.g. `waste_management_dev_20261022_120000Z.pgdump`).
- Automatically generates an accompanying SHA-256 checksum file (`.pgdump.sha256`).
- Atomically locks `.backup_waste_management_dev.lock` during operation to prevent concurrent corruptions.

### 8.2 Verify Backup Integrity (Non-Destructive)
```powershell
# Validate file format and SHA-256 hash without performing database restore
powershell -ExecutionPolicy Bypass -File scripts/db-restore.ps1 -BackupFile backups/<backup_filename>.pgdump -VerifyOnly
```

### 8.3 Safe Restore into Disposable Verification Database
```powershell
$env:DB_ADMIN_USER = "waste_dba_admin"
$env:DB_ADMIN_PASSWORD = "local_dba_password_placeholder"

# Restores schema and records into a disposable target for pre-flight verification
powershell -ExecutionPolicy Bypass -File scripts/db-restore.ps1 -BackupFile backups/<backup_filename>.pgdump -TargetDb waste_restore_verify_01 -Force
```

### 8.4 Active Database Overwrite Safeguard
> [!CAUTION]
> Restoring directly into the active application database (`waste_management_dev`) is strictly prohibited by default. The script halts with `[SAFETY_HALT]` unless the explicit `-ForceDestructiveOverwrite` switch is provided, which enables `--clean --if-exists` object replacement.

---

## 9. Stopping Local Services Safely

1. In the backend terminal (`npm run dev:backend`), press `Ctrl + C`.
   - The server catches `SIGINT` and `SIGTERM`, cleanly closes HTTP listeners, releases PostgreSQL connection pools, and stops the embedded PostgreSQL daemon.
2. In the frontend terminal (`npm run frontend:dev`), press `Ctrl + C` or type `q` to terminate the Vite development server.

---

## 10. Troubleshooting Common Startup Issues

### Issue 1: Port 5432 Conflict (`EADDRINUSE`)
- **Cause**: An existing PostgreSQL server or another service is already listening on port 5432.
- **Remedy**: `dev-server.ts` will detect this and automatically attempt to use the existing database. If that database lacks the demo credentials, either shut down the external PostgreSQL service or specify an alternate port:
  ```powershell
  $env:DB_PORT="5433"; npm run dev:backend
  ```

### Issue 2: Lingering Embedded PostgreSQL Lock
- **Cause**: A previous development process was abruptly terminated (e.g. killed via Task Manager), leaving a lock file in `.tmp_dev_pg_5432`.
- **Remedy**: `dev-server.ts` automatically attempts `pg_ctl stop -m immediate` and retries directory cleanup. If a lock persists:
  ```powershell
  Get-Process -Name postgres -ErrorAction SilentlyContinue | Stop-Process -Force
  Remove-Item -Recurse -Force .tmp_dev_pg_5432 -ErrorAction SilentlyContinue
  ```

### Issue 3: Port 3000 or Port 5173 in Use
- **Remedy**: Identify and stop the process occupying the port:
  ```powershell
  Get-NetTCPConnection -LocalPort 3000, 5173 -ErrorAction SilentlyContinue | Select-Object OwningProcess, LocalPort
  Stop-Process -Id <PID> -Force
  ```

---

## 11. Statutory Policy & Pilot Invariants Warning

> [!WARNING]
> **SIMULATED LOCAL PILOT ONLY:**
> 1. All payment processing in this platform is executed through the `MOCK_GATEWAY` simulator. No real money or bank accounts are accessed.
> 2. Doorstep cash collection is strictly disabled (`doorstepCashEnabled = false`).
> 3. Statutory tax policies and municipal accounting policies remain unconfirmed (`taxPolicyConfirmed = false`, `accountingPolicyConfirmed = false`).
> 4. Do not activate live payment providers, UPI endpoints, or live municipal government APIs in local development.
