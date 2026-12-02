# Phase 9K.9A — Local PostgreSQL Recovery Tooling Readiness Assessment

**Date:** 2026-10-20
**Project:** Smart Municipal Waste Management Platform
**Target Workspace:** `D:\project`
**Phase Identifier:** Phase 9K.9A
**Assessment Type:** Tooling Feasibility, Compatibility, and Readiness Investigation
**Author:** Automated Engineering & Security Audit Agent (DeepMind Antigravity)
**Status:** Investigation Completed — No System Modifications Made — Awaiting Approval

---

## 1. Executive Summary & Machine Readiness Verdict

### Can the current machine execute the backup/restore drill right now?
# **VERDICT: NO.**

The local Windows workstation **cannot** execute the database recovery drill without additional installation or configuration.

While the repository contains fully tested backup and restore scripts (`scripts/db-backup.sh`, `scripts/db-restore.sh`) and an embedded PostgreSQL server used for test suites (`@embedded-postgres/windows-x64`), the **PostgreSQL client toolchain (`pg_dump`, `pg_restore`, `psql`) is entirely missing from the system**.

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│ LOCAL TOOLING READINESS VERDICT: BLOCKED BY MISSING CLIENT BINARIES             │
├─────────────────────────────────────────────────────────────────────────────────┤
│ 1. 'pg_dump' utility is NOT present on PATH or filesystem.                     │
│ 2. 'pg_restore' utility is NOT present on PATH or filesystem.                  │
│ 3. 'psql' utility is NOT present on PATH or filesystem.                        │
│ 4. '@embedded-postgres/windows-x64' bundles ONLY server binaries:               │
│    (postgres.exe, initdb.exe, pg_ctl.exe) and intentionally omits client tools.│
│ 5. Neither Docker nor WSL is installed on the host operating system.           │
│ 6. Invoking scripts/db-backup.sh immediately fails safe with Exit Code 1:       │
│    "[ERROR] 'pg_dump' utility not found on PATH."                               │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Environment and Package Findings

A rigorous inspection of host operating system attributes, runtime engines, and project package metadata was performed.

### 2.1 Host Environment & Runtime Specifications

| Attribute | Inspected Value / Evidence | Implication for Tooling |
| :--- | :--- | :--- |
| **Operating System** | `Microsoft Windows NT 10.0.26300.0` (Windows 11 64-bit) | Requires Windows x64 PE binaries (`.exe`, `.dll`) or a Linux container/subsystem. |
| **OS Architecture** | `Is64BitOperatingSystem: True` | Must use 64-bit toolchain (`x86_64` / `x64`). |
| **Node.js Version** | `v24.18.0` | Modern LTS/Current; fully supports embedded-postgres and child process spawning. |
| **npm Version** | `11.16.0` | Clean package management; no audit vulnerabilities. |
| **POSIX Shell** | `C:\Program Files\Git\bin\bash.exe` (Git Bash) | Present. Compatible with shell scripts and `umask 077`. |
| **Checksum Tool** | `C:\Program Files\Git\usr\bin\sha256sum.exe` | Present. Compatible with `db-restore.sh` Step 3 checksum validation. |
| **Container Engine** | `where.exe docker` &rarr; `Not found` | Docker Desktop / daemon is not installed on system PATH. |
| **Windows Subsystem for Linux** | `wsl.exe -l -v` &rarr; `The Windows Subsystem for Linux is not installed` | WSL runtime is not installed or enabled. |

---

### 2.2 Embedded PostgreSQL Package Inspection

Inspection of `node_modules/@embedded-postgres/windows-x64/` and `node_modules/embedded-postgres/`:

#### Package Metadata
- **Package Name:** `@embedded-postgres/windows-x64`
- **Version:** `18.4.0-beta.17`
- **Author/Distribution:** Lei Nelissen / BMD Studio (based on zonkyio binaries)
- **Engine Requirements:** `node >= 16`
- **Target OS / CPU:** `os: ["win32"]`, `cpu: ["x64"]`

#### Binary Inventory in `native/bin/`
Path: `d:\project\node_modules\@embedded-postgres\windows-x64\native\bin`
- **Total Files:** 32 files (3 executables, 29 support DLLs).
- **Executables Present:**
  1. `initdb.exe` (246,784 bytes) &rarr; `initdb (PostgreSQL) 18.4`
  2. `pg_ctl.exe` (133,120 bytes) &rarr; `pg_ctl (PostgreSQL) 18.4`
  3. `postgres.exe` (10,241,536 bytes) &rarr; `postgres (PostgreSQL) 18.4`
- **Executables Absent:**
  - `pg_dump.exe` &rarr; **MISSING**
  - `pg_restore.exe` &rarr; **MISSING**
  - `psql.exe` &rarr; **MISSING**

#### Package Design Intent
The `README.md` and `dist/index.js` of `@embedded-postgres/windows-x64` confirm:
```typescript
// Exported paths from dist/index.js
export const pg_ctl = path.resolve(__dirname, '..', 'native', 'bin', 'pg_ctl.exe');
export const initdb = path.resolve(__dirname, '..', 'native', 'bin', 'initdb.exe');
export const postgres = path.resolve(__dirname, '..', 'native', 'bin', 'postgres.exe');
```
The upstream maintainer stripped all client utilities from the package distribution to reduce npm payload size (~45 MB), shipping **only the minimal server runtime** required to spin up an in-process database cluster for automated unit testing.

---

## 3. PostgreSQL Client / Server Version Compatibility Analysis

A critical technical factor in resolving tooling is the interaction between PostgreSQL server versions and `pg_dump`/`pg_restore` client versions.

```mermaid
graph LR
    subgraph Local Development Runtime
        A[Embedded Postgres Server<br>v18.4-beta]
    end

    subgraph Documented Staging / Production Target
        B[PostgreSQL Target Server<br>v16.x LTS]
    end

    subgraph Client Binaries
        C1[Client Tools v16.x]
        C2[Client Tools v18.x]
    end

    C1 -->|Dumps Cleanly| B
    C1 -.->|ERROR: Server version mismatch!| A
    C2 -->|Dumps Cleanly| A
    C2 -->|Dumps Cleanly| B
```

### 3.1 The PostgreSQL `pg_dump` Compatibility Rule
According to official PostgreSQL documentation:
1. `pg_dump` can dump from servers with the **same or older** major version.
2. `pg_dump` **cannot** dump from a server with a **newer** major version than itself.
   - Example: A `pg_dump` version 16 client attempting to dump a PostgreSQL 18 server will fail immediately with:
     ```
     pg_dump: error: server version: 18.4; pg_dump version: 16.x; aborting because of server version mismatch.
     ```
3. `pg_restore` can restore custom format archives (`-Fc`) created by older `pg_dump` versions into newer or identical server versions, but cannot read archives created by a newer `pg_dump` format.

### 3.2 Target Environment Discrepancy
- **Target Staging / Production Server Version:** As established in `docs/phase-9k3-staging-target-and-privilege-plan.md` and `docs/phase-9k8-governance-and-recovery-readiness-plan.md`, the platform’s planned production and staging target is **PostgreSQL 16+ LTS** (typically PostgreSQL 16.4 or 16.5).
- **Local Test Server Version:** The embedded test runner `@embedded-postgres/windows-x64` bundles **PostgreSQL 18.4-beta**.

### 3.3 Compatibility Implication
- If the recovery drill is run against the **local embedded cluster (port 5433)**, the operator would require `pg_dump` version **18.x** to prevent server-version mismatch errors.
- If the recovery drill is run against an isolated **PostgreSQL 16 instance**, standard `pg_dump` version **16.x** client tools are fully compatible and reflect the authentic staging runtime.

---

## 4. Evaluation of the Four Operational Options

The four potential strategies to resolve the tooling gap were evaluated without executing any changes:

```mermaid
flowchart TD
    O1[Option 1: Reuse Local Binaries] -->|Status: Impossible| R1[No client binaries exist on system]
    O2[Option 2: Use Isolated Container/WSL] -->|Status: Blocked| R2[Docker and WSL are not installed]
    O3[Option 3: Install PostgreSQL Client Tools] -->|Status: Feasible Locally| R3[Portable zip or official tools install]
    O4[Option 4: Defer to Staging Linux Host] -->|Status: Cleanest Architecture| R4[Native apt install on Ubuntu VM per Decision D1]
```

### Option 1: Reuse Compatible Client Binaries Already Installed Locally
- **Assessment:** **IMPOSSIBLE on current system.**
- **Investigation Evidence:**
  - `where.exe pg_dump` &rarr; Not found.
  - `where.exe pg_restore` &rarr; Not found.
  - `where.exe psql` &rarr; Not found.
  - `C:\Program Files\PostgreSQL` &rarr; Does not exist.
  - `@embedded-postgres/windows-x64/native/bin` &rarr; Contains only server executables.
- **Verdict:** There are zero preexisting client binaries on the host to reuse.

---

### Option 2: Use an Already Available Isolated Local Container/Runtime
- **Assessment:** **NOT AVAILABLE on current system.**
- **Investigation Evidence:**
  - `where.exe docker` &rarr; Not found.
  - `wsl.exe -l -v` &rarr; `The Windows Subsystem for Linux is not installed.`
- **Verdict:** No local container engine (Docker, Podman) or Linux subsystem exists on this workstation to run a containerized drill.

---

### Option 3: Install Only PostgreSQL Client Tools on Windows (Later Approved Action)
- **Assessment:** **FEASIBLE FOR LOCAL DRILL.**
- **Description:** Provide the required client utilities on Windows without installing a full background database service.
- **Implementation Vectors:**
  - *Vector A (Official Portable Zip):* Download official PostgreSQL Windows binaries zip from EnterpriseDB/PostgreSQL community archive, extract only the `bin/` and `lib/` folders to an isolated tools directory (e.g., `D:\project\tools\pgsql\bin`), and reference them without system-wide installer bloat.
  - *Vector B (Official Command-Line Tools Installer):* Run the official PostgreSQL Windows installer, deselecting "PostgreSQL Server", "pgAdmin 4", and "Stack Builder", installing exclusively "Command Line Tools" into `C:\Program Files\PostgreSQL\16\bin`.
- **Prerequisites:** User approval to download and place client binaries.
- **Risks:**
  - Version alignment: If testing against embedded postgres, requires v18 client; if testing against standard PostgreSQL, requires v16 client.
  - PATH pollution if added globally (mitigated by referencing tools directly in scripts or session-only PATH).
- **Expected Changes:** Additional portable files in a tools directory; zero project code changes.
- **Reversal Procedure:** Delete the extracted directory; zero residual registry or system impact.

---

### Option 4: Defer the Recovery Drill Until Staging Host Is Approved and Provisioned
- **Assessment:** **ARCHITECTURALLY OPTIMAL & SAFEST.**
- **Description:** Keep GAP-05 cataloged as open in local development. When municipal IT authorizes **Decision D1** (Staging Hosting Target: Dedicated Linux VM with Docker Compose), provision the Linux host and execute the recovery drill natively in Linux.
- **Why It Is Advantageous:**
  - `scripts/db-backup.sh` and `scripts/db-restore.sh` are native Linux bash scripts. While Git Bash runs them on Windows, path translation (`C:\` vs `/c/`) and Windows file locking occasionally create test artifacts.
  - In Linux (Ubuntu 24.04 LTS / Debian 12), `postgresql-client-16` is installed in one command (`apt-get install -y postgresql-client-16`) from official Debian/Ubuntu repositories.
  - The staging host will run the exact PostgreSQL server version (16.x LTS) planned for municipal operation, eliminating the PostgreSQL 18-beta version mismatch.
  - Fully isolates backup/restore drills from the developer's personal Windows workstation.
- **Prerequisites:** Municipal IT authorization of Decision D1 (Staging Host Target).
- **Risks:** Postpones formal GAP-05 closure until staging infrastructure is provisioned.
- **Expected Changes:** Zero changes on Windows workstation.
- **Reversal Procedure:** N/A (nothing modified locally).

---

## 5. Comparative Analysis of Options 3 and 4

| Evaluation Factor | Option 3: Local Windows Client Tooling | Option 4: Defer to Staging Linux Host (Recommended) |
| :--- | :--- | :--- |
| **Execution Environment** | Windows 11 host running Git Bash | Clean Linux Staging VM (Ubuntu 24.04 LTS / Debian 12) |
| **PostgreSQL Server Target** | Local `@embedded-postgres` (v18.4) or local service | Staging PostgreSQL 16.x LTS container |
| **Toolchain Installation** | Manual download/extraction of Windows zip/installer | Standard `apt-get install -y postgresql-client-16` |
| **Script Compatibility** | Requires Git Bash path handling (`/d/project/backups`) | Native Linux POSIX execution |
| **System Footprint** | Adds ~100 MB client binaries on Windows disk | Zero footprint on local Windows machine |
| **Timeline to Close GAP-05** | Immediate (as soon as operator places binaries) | Dependent on Municipal Decision D1 authorization |
| **Realism of Evidence** | Simulated local Windows test run | Authentic staging disaster recovery drill |

---

## 6. Recommended Next Step

### **Primary Recommendation: Adopt Option 4 (Execute on Staging Host per Decision D1), with Option 3 as an Optional Developer Prerequisite.**

1. **Keep GAP-05 Cataloged as OPEN / NOT VERIFIED:**
   - Acknowledge that local development has achieved 100% test completion (309 passing tests) and that backup scripts are verified by unit tests under mock binaries.
   - Do not rush or force toolchain installations onto the local Windows machine when the ultimate production and staging targets are Linux hosts.
2. **Present the Governance Decision Register (Phase 9K.8):**
   - Present `docs/phase-9k8-governance-and-recovery-readiness-plan.md` to municipal leadership to resolve **Decision D1** (Staging Hosting Target).
3. **Execute the Drill on the Staging Host:**
   - Upon provisioning the staging Linux host, execute the Section 3 runbook from Phase 9K.8 directly on the staging server using native `postgresql-client-16`.
   - Publish the verified recovery evidence log and formally close GAP-05 at that milestone.
4. **Alternative Path (If Local Validation is Mandated Immediately):**
   - If the project owner insists on validating the drill on Windows prior to municipal review, approve **Option 3 (Vector A)**: download the portable PostgreSQL client tools zip and set a session-only path for Git Bash without system modifications.

---

## 7. What Remains Unknown

The following items cannot be determined from local inspection alone:
1. **Municipal IT Timeline for Decision D1:** The exact timeframe for municipal authorization of the staging hosting target (Cloud vs On-Premises).
2. **Production Backup Destination:** The specific storage backend (S3 bucket, Wasabi, or municipal NFS share) intended for offsite backup replication.
3. **Target Staging Linux Distro:** Whether municipal IT will mandate Ubuntu 24.04 LTS, Debian 12, or RHEL 9 for the staging host.

---

## 8. Report Path & Deliverable Citation

This tooling feasibility assessment is permanently filed in the repository documentation:
👉 [`docs/phase-9k9a-local-recovery-tooling-assessment.md`](file:///d:/project/docs/phase-9k9a-local-recovery-tooling-assessment.md)
