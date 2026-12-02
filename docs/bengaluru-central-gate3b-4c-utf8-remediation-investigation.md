# Gate 3B.4C — Read-Only UTF-8 Database Remediation Investigation Report

**Investigation Date:** 2026-10-30T06:37:00.000Z (Local: 2026-10-30T12:07:00+05:30)  
**Target Municipality:** Bengaluru Central City Corporation (63 statutory wards)  
**Investigation Scope:** PostgreSQL Cluster Encoding, Application Config & Safe Remediation Paths  
**Execution Mode:** STRICTLY READ-ONLY (Zero Database Modifications, Zero Configuration Edits)  
**Status:** COMPLETE — FINDINGS VERIFIED & REMEDIATION PATHS IDENTIFIED  

---

## 1. Executive Summary

Under **Gate 3B.4C**, a comprehensive, non-mutating investigation was conducted across the PostgreSQL 18.4 cluster and the application codebase to determine how to achieve a UTF-8 compliant environment for importing official Kannada municipal boundary records without modifying or deleting existing data.

### Key Verified Findings:
1. **Cluster Encoding State:** The active PostgreSQL cluster contains exactly 4 databases (`postgres`, `template0`, `template1`, `waste_management_dev`). **All four databases are encoded in `WIN1252`** with collation/ctype `English_United States.1252`.
2. **Zero Existing UTF-8 Databases:** There is **no existing UTF-8 database** in the current cluster.
3. **Failed Import Left No Changes:** Verification confirmed that `waste_management_dev` remains in its clean pre-import baseline state:
   - `ref_import_batches` = **0 rows**
   - `ref_municipal_corporations` = **0 rows**
   - `ref_ward_boundaries` = **0 rows**
   - `schema_migrations` = **14 records**
   - `tenants` = **2 records**
   - `users` = **6 records**
   - `properties`, `vehicles`, `bills`, `journal_entries` = **0 rows**
4. **Application Configuration Modularity:**
   The application database connection is driven by standard environment variables:
   - `DB_NAME` (default: `waste_management_dev`)
   - `DB_HOST`, `DB_PORT`, and role-based credential pairs for `admin`, `migration`, and `runtime`.
   - The application does not hardcode `waste_management_dev`; pointing to a dedicated database name (e.g., `waste_management_utf8` or `waste_management_bengaluru`) is natively supported.
5. **Role Privilege Architecture:**
   - The `postgres` superuser has `rolcreatedb = true`.
   - The dedicated cluster maintenance role `waste_dba_admin` does not currently possess `rolcreatedb`, but `postgres` can create databases.
   - Importantly, in PostgreSQL on Windows, `CREATE DATABASE ... ENCODING 'UTF8'` **fails if template1 is WIN1252** unless the collation is explicitly set to `C` or `POSIX` (or a compatible ICU collation).

---

## 2. PostgreSQL Cluster Database Inventory (Read-Only SQL Inspection)

A query of `pg_database` and `pg_roles` revealed the complete cluster state:

| Database Name | Encoding | Collation (`datcollate`) | CType (`datctype`) | Owner | Is Template? | Allow Conn? |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `postgres` | `WIN1252` | `English_United States.1252` | `English_United States.1252` | `postgres` | `false` | `true` |
| `template0` | `WIN1252` | `English_United States.1252` | `English_United States.1252` | `postgres` | `true` | `false` |
| `template1` | `WIN1252` | `English_United States.1252` | `English_United States.1252` | `postgres` | `true` | `true` |
| `waste_management_dev` | `WIN1252` | `English_United States.1252` | `English_United States.1252` | `postgres` | `false` | `true` |

### Cluster Details:
- **Server Version:** `PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`.
- **Client Encoding:** `UTF8`.
- **Server Encoding:** `WIN1252`.
- **Suitability Assessment:**
  - `waste_management_dev` cannot store Kannada Unicode characters (`\u0C80-\u0CFF`).
  - There are zero existing UTF-8 databases available on this cluster.

---

## 3. Application Database Configuration & Dependency Analysis

Static inspection of [`src/config/index.ts`](file:///d:/project/src/config/index.ts), [`src/db/pool.ts`](file:///d:/project/src/db/pool.ts), [`src/db/migrate.ts`](file:///d:/project/src/db/migrate.ts), and [`scripts/dev-server.ts`](file:///d:/project/scripts/dev-server.ts) established:

### 3.1 Database Name Selection
- The database name is resolved via:
  ```typescript
  get name() {
    return process.env.DB_NAME || 'waste_management_dev';
  }
  ```
- All three database pools (`runtimePool`, `migrationPool`, `adminPool`) in `src/db/pool.ts` use `config.database.name`.
- **Safe Isolation:** Changing `DB_NAME` in a run environment allows the application to connect to a new database without affecting `waste_management_dev`.

### 3.2 Role Separation & Permissions
- `waste_dba_admin`: Cluster administrative maintenance role.
- `waste_migration_user`: Schema owner of `public`. Applies DDL migrations.
- `waste_app_user`: Unprivileged runtime role (`NOSUPERUSER`, `NOBYPASSRLS`). DML only.

### 3.3 Startup Migration Execution Context
- **Core Application (`src/index.ts` / `src/app.ts`):** Does **NOT** run migrations on startup. Runs strictly as `waste_app_user`.
- **Development Server (`scripts/dev-server.ts`):** Runs `runBootstrap()`, `runMigrations()`, and `seedDemoData()` on boot.
- **Embedded PostgreSQL Harness (`.tmp_dev_pg_5432`):** When `scripts/dev-server.ts` boots its embedded binary, it initializes the cluster using the Windows host default locale unless overridden with `initdb` flags (`-E UTF8`).

### 3.4 Operational Dependency on Existing Data
- In `waste_management_dev`, the only existing data consists of:
  - 2 demo tenants: *Verdant Hills Municipal Council* (`VHMC`) and *Oceanfront Nagar Panchayat* (`ONP`).
  - 6 synthetic demo users (`Aarav Sharma`, `Vikram Singh`, `Ramesh Kumar`, `Sunita Patel`, etc.).
  - 0 live properties, 0 vehicles, 0 bills, 0 journals, and 0 citizen accounts.
- These records are synthetic test fixtures generated by `src/db/seed.ts`. They do not contain live historical data.

---

## 4. Verification of Failed Import Integrity (Zero State Change)

A read-only query verified that the failed import transaction in Gate 3B.4B rolled back completely without modifying a single row:

| Entity | Verified Count | Status |
| :--- | :---: | :---: |
| `ref_import_batches` | **0** | Clean (Zero rows) |
| `ref_municipal_corporations` | **0** | Clean (Zero rows) |
| `ref_ward_boundaries` | **0** | Clean (Zero rows) |
| `schema_migrations` | **14** | Intact (Migrations 001–014 recorded) |
| `tenants` | **2** | Intact (Verdant Hills, Oceanfront) |
| `users` | **6** | Intact (Demo staff and citizens) |
| `properties` | **0** | Intact |
| `vehicles` | **0** | Intact |
| `bills` | **0** | Intact |
| `journal_entries` | **0** | Intact |

The failed import caused zero corruption, zero partial rows, and zero schema mutations.

---

## 5. Technical Constraints of Creating a UTF-8 Database on Windows PostgreSQL

Because `template1` is encoded in `WIN1252`, executing a simple:
```sql
CREATE DATABASE waste_management_utf8 ENCODING 'UTF8';
```
against PostgreSQL on Windows will trigger the following PostgreSQL engine error:
```
ERROR: encoding UTF8 does not match locale "English_United States.1252" of template database "template1"
```

### The Standard PostgreSQL Resolution on Windows:
To create a UTF-8 database when `template1` has a Windows code-page locale, PostgreSQL requires specifying a binary/neutral collation:
```sql
CREATE DATABASE waste_management_utf8 
  WITH ENCODING = 'UTF8' 
       LC_COLLATE = 'C' 
       LC_CTYPE = 'C' 
       TEMPLATE = template0;
```
Using `TEMPLATE = template0` with `LC_COLLATE = 'C'` and `LC_CTYPE = 'C'` succeeds on Windows without requiring cluster re-initialization.

---

## 6. Recommended Safe Remediation Paths

| Remediation Path | Action Summary | Impact on `waste_management_dev` | Recommended? |
| :--- | :--- | :--- | :--- |
| **Path 1: Parallel UTF-8 Database (Non-Destructive)** | 1. Create a parallel database `waste_management_utf8` using `TEMPLATE = template0 LC_COLLATE = 'C' ENCODING = 'UTF8'`.<br>2. Run `bootstrap`, `migrate` (001–014), and `seed` against the new database.<br>3. Execute the authorized municipal reference import against `waste_management_utf8`. | **Zero Impact:** `waste_management_dev` remains completely untouched as an archived WIN1252 instance. | **STRONGLY RECOMMENDED** |
| **Path 2: Re-Initialize Embedded Postgres Cluster in UTF-8** | Stop the dev server, initialize `.tmp_dev_pg_5432` with `initdb -E UTF8 --locale=C`, and run `npm run dev:backend`. | Recreates the local development database cleanly with UTF-8. All synthetic demo fixtures re-seeded automatically. | **Viable Alternative** |

---

## 7. Distinguishing Verified Findings from Assumptions

- **Verified Finding:** Cluster has 4 databases, all encoded in `WIN1252`. (Source: `pg_database` query).
- **Verified Finding:** Zero rows exist in reference tables; failed transaction left no side-effects. (Source: direct count queries).
- **Verified Finding:** Application database selection is fully dynamic via `config.database.name`. (Source: `src/config/index.ts`).
- **Verified Finding:** Kannada characters require UTF-8 encoding. (Source: Unicode standard and PostgreSQL error message).
- **Verified Technical Fact:** Creating UTF-8 databases on a Windows WIN1252 cluster requires `LC_COLLATE = 'C'` and `TEMPLATE = template0`. (Source: PostgreSQL official documentation).

---

## 8. Gate 3B.4C Conclusion & Hold

The investigation is complete:
- The root cause is definitively established: all databases in the current cluster are `WIN1252`.
- A non-destructive remediation path exists: creating a parallel database (`waste_management_utf8`) with `ENCODING = 'UTF8'`, preserving `waste_management_dev` completely intact.

> [!IMPORTANT]
> **GATE 3B HOLD:**  
> The agent has stopped. No databases have been created, modified, or dropped. No configurations or `.env` files have been edited.  
> Awaiting your explicit review and instructions on which remediation path to authorize.

