#!/usr/bin/env bash
# ==============================================================================
# Smart Municipal Waste Management Platform - Database Restore Script
# ==============================================================================
# Format: Restores from PostgreSQL Custom format (.pgdump) using pg_restore
# Strict mode: -E (errtrace), -e (exit on error), -u (nounset), -o pipefail
# Safety First: Never defaults to active application database; verifies checksums
# ==============================================================================

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Default values
DEFAULT_HOST="localhost"
DEFAULT_PORT="5432"
ACTIVE_APP_DB="waste_management_dev"

# Runtime variables
DB_HOST="${DB_HOST:-${DEFAULT_HOST}}"
DB_PORT="${DB_PORT:-${DEFAULT_PORT}}"
TARGET_DB="${RESTORE_TARGET_DB:-}"
BACKUP_FILE=""
DB_USER="${DB_ADMIN_USER:-${DB_MIGRATION_USER:-}}"
DB_PASSWORD="${DB_ADMIN_PASSWORD:-${DB_MIGRATION_PASSWORD:-}}"
FORCE_DESTRUCTIVE=0
VERIFY_ONLY=0

# Usage banner
usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS] --backup-file <path> --target-db <name>

Safely validates checksum and restores a PostgreSQL custom-format backup (.pgdump).

Required Options:
  --backup-file <path>         Path to the .pgdump artifact to restore
  --target-db <name>           Destination database name (must be specified explicitly)

Optional Options:
  --host <host>                Database server host (or set DB_HOST, default: ${DEFAULT_HOST})
  --port <port>                Database server port (or set DB_PORT, default: ${DEFAULT_PORT})
  --user <user>                Database role (or set DB_ADMIN_USER / DB_MIGRATION_USER)
  --force-destructive-overwrite Required if target-db matches active database (${ACTIVE_APP_DB})
                               or if existing tables will be dropped/cleaned
  --verify-only                Validate file format and SHA-256 checksum without restoring
  -h, --help                   Display this help message and exit

Environment Variables:
  RESTORE_TARGET_DB, DB_HOST, DB_PORT, DB_ADMIN_USER, DB_ADMIN_PASSWORD,
  DB_MIGRATION_USER, DB_MIGRATION_PASSWORD, PGPASSWORD

Safety Constraints & Prerequisites:
  1. Restoring into the active application database ('${ACTIVE_APP_DB}') is rejected
     by default. Operators MUST restore into a disposable verification database
     (e.g. 'waste_restore_verify_<timestamp>') to validate data before any promotion.
  2. The SHA-256 checksum file (<backup-file>.sha256) MUST exist and match the artifact.
  3. pg_dump does NOT export cluster-wide roles. Application roles (waste_dba_admin,
     waste_migration_user, waste_app_user) must already exist in PostgreSQL via:
     npm run db:bootstrap
  4. Restoration does NOT automatically switch application traffic or modify .env.
EOF
}

# Parse CLI arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-file)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --backup-file" >&2; exit 1; }
      BACKUP_FILE="$2"
      shift 2
      ;;
    --target-db)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --target-db" >&2; exit 1; }
      TARGET_DB="$2"
      shift 2
      ;;
    --host)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --host" >&2; exit 1; }
      DB_HOST="$2"
      shift 2
      ;;
    --port)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --port" >&2; exit 1; }
      DB_PORT="$2"
      shift 2
      ;;
    --user)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --user" >&2; exit 1; }
      DB_USER="$2"
      shift 2
      ;;
    --force-destructive-overwrite)
      FORCE_DESTRUCTIVE=1
      shift
      ;;
    --verify-only)
      VERIFY_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

cleanup() {
  unset PGPASSWORD || true
}
trap cleanup EXIT INT TERM HUP

# 1. Validate required parameters
if [[ -z "${BACKUP_FILE}" ]]; then
  echo "[ERROR] --backup-file is required. Specify the path to the .pgdump artifact." >&2
  exit 1
fi

if [[ ${VERIFY_ONLY} -eq 0 && -z "${TARGET_DB}" ]]; then
  echo "[ERROR] --target-db is required. You must explicitly specify the destination database." >&2
  echo "[ERROR] Safety invariant: Restoring without an explicit target database name is prohibited." >&2
  exit 1
fi

# 2. Validate backup artifact existence and non-zero size
if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "[ERROR] Backup artifact does not exist: ${BACKUP_FILE}" >&2
  exit 1
fi

if [[ ! -s "${BACKUP_FILE}" ]]; then
  echo "[ERROR] Backup artifact is empty (0 bytes): ${BACKUP_FILE}" >&2
  exit 1
fi

# 3. Check for and validate SHA-256 checksum
CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [[ ! -f "${CHECKSUM_FILE}" ]]; then
  echo "[ERROR] Required SHA-256 checksum file missing: ${CHECKSUM_FILE}" >&2
  echo "[ERROR] Restoration is aborted to prevent corrupt or tampered data injection." >&2
  exit 1
fi

echo "[INFO] Verifying SHA-256 checksum of backup artifact..."
BACKUP_DIR="$(cd "$(dirname "${BACKUP_FILE}")" && pwd)"
BACKUP_BASE="$(basename "${BACKUP_FILE}")"
CHECKSUM_BASE="$(basename "${CHECKSUM_FILE}")"

CHECKSUM_OK=0
if command -v sha256sum >/dev/null 2>&1; then
  if (cd "${BACKUP_DIR}" && sha256sum -c "${CHECKSUM_BASE}" >/dev/null 2>&1); then
    CHECKSUM_OK=1
  fi
elif command -v shasum >/dev/null 2>&1; then
  if (cd "${BACKUP_DIR}" && shasum -a 256 -c "${CHECKSUM_BASE}" >/dev/null 2>&1); then
    CHECKSUM_OK=1
  fi
else
  # Manual hash extraction comparison
  EXPECTED_HASH="$(awk '{print $1}' "${CHECKSUM_FILE}")"
  if command -v openssl >/dev/null 2>&1; then
    ACTUAL_HASH="$(openssl dgst -sha256 "${BACKUP_FILE}" | awk '{print $NF}')"
    if [[ "${EXPECTED_HASH}" == "${ACTUAL_HASH}" ]]; then
      CHECKSUM_OK=1
    fi
  fi
fi

if [[ ${CHECKSUM_OK} -ne 1 ]]; then
  echo "[CHECKSUM_MISMATCH] SHA-256 verification failed for ${BACKUP_FILE}." >&2
  echo "[CHECKSUM_MISMATCH] The file may be corrupted, truncated, or tampered with." >&2
  exit 1
fi
echo "[INFO] Checksum verification PASSED."

# If verify-only flag is set, stop here
if [[ ${VERIFY_ONLY} -eq 1 ]]; then
  echo "[SUCCESS] Backup artifact and checksum verified successfully. No restore performed."
  exit 0
fi

# 4. Enforce Target Safety Invariants
# Guard against accidental destructive overwrite of active application database
ACTIVE_DB_CHECK="${DB_NAME:-${ACTIVE_APP_DB}}"
if [[ "${TARGET_DB}" == "${ACTIVE_DB_CHECK}" && ${FORCE_DESTRUCTIVE} -ne 1 ]]; then
  echo "[SAFETY_HALT] Target database '${TARGET_DB}' matches the active application database." >&2
  echo "[SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records." >&2
  echo "[SAFETY_HALT] RECOMMENDED WORKFLOW:" >&2
  echo "  1. Restore into a disposable verification database: --target-db waste_restore_verify_$(date +%s)" >&2
  echo "  2. Run validation queries and integration checks against the restored database." >&2
  echo "  3. If intentional emergency overwrite is required, pass: --force-destructive-overwrite" >&2
  exit 1
fi

# 5. Verify pg_restore utility
if ! command -v pg_restore >/dev/null 2>&1; then
  echo "[ERROR] 'pg_restore' utility not found on PATH. Ensure PostgreSQL client tools are installed." >&2
  exit 1
fi

# 6. Verify database user configuration
if [[ -z "${DB_USER}" ]]; then
  echo "[ERROR] Database user is required. Provide --user or set DB_ADMIN_USER / DB_MIGRATION_USER." >&2
  exit 1
fi

echo "[INFO] Starting PostgreSQL restore..."
echo "[INFO] Source Artifact: ${BACKUP_FILE}"
echo "[INFO] Target Host: ${DB_HOST}:${DB_PORT}"
echo "[INFO] Target Database: ${TARGET_DB}"
echo "[INFO] Database User: ${DB_USER}"

# 7. Execute pg_restore
# Use PGPASSWORD to avoid exposure in command-line arguments
export PGHOST="${DB_HOST}"
export PGPORT="${DB_PORT}"
export PGDATABASE="${TARGET_DB}"
export PGUSER="${DB_USER}"
if [[ -n "${DB_PASSWORD}" ]]; then
  export PGPASSWORD="${DB_PASSWORD}"
fi

# Build pg_restore options:
# --exit-on-error: Terminate immediately upon any SQL error
# --no-owner: Do not set ownership of objects to match the original dump; allows restore under target role
RESTORE_OPTS=(--exit-on-error --no-owner)

if [[ ${FORCE_DESTRUCTIVE} -eq 1 ]]; then
  echo "[WARNING] Destructive mode enabled. Existing objects in target database will be dropped if present."
  RESTORE_OPTS+=(--clean --if-exists)
fi

echo "[INFO] Executing pg_restore into '${TARGET_DB}'..."
if ! pg_restore "${RESTORE_OPTS[@]}" -d "${TARGET_DB}" "${BACKUP_FILE}"; then
  echo "[ERROR] pg_restore failed with a non-zero exit code." >&2
  echo "[ERROR] RECOVERY GUIDANCE:" >&2
  echo "  - The target database '${TARGET_DB}' may be in an incomplete or inconsistent state." >&2
  echo "  - Do NOT redirect application traffic to '${TARGET_DB}'." >&2
  echo "  - Inspect PostgreSQL server logs for foreign-key, constraint, or role errors." >&2
  echo "  - Confirm all cluster roles exist by running: npm run db:bootstrap" >&2
  exit 1
fi

echo "[SUCCESS] Database restoration into '${TARGET_DB}' completed successfully."
echo "[INFO] Next Recommended Steps:"
echo "  1. Run readiness query: SELECT count(*) FROM schema_migrations;"
echo "  2. Validate Row-Level Security: Ensure tenant RLS policies are active on public tables."
echo "  3. Execute health checks before updating any application connection configurations."

exit 0
