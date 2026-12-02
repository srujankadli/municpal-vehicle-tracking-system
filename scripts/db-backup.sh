#!/usr/bin/env bash
# ==============================================================================
# Smart Municipal Waste Management Platform - Database Backup Script
# ==============================================================================
# Format: PostgreSQL Custom format (-F c)
# Strict mode: -E (errtrace), -e (exit on error), -u (nounset), -o pipefail
# Umask: 077 (owner-only read/write permissions on created artifacts)
# ==============================================================================

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Default values
DEFAULT_HOST="localhost"
DEFAULT_PORT="5432"
DEFAULT_DB="waste_management_dev"
DEFAULT_OUTPUT_DIR="${PROJECT_ROOT}/backups"

# Runtime variables
DB_HOST="${DB_HOST:-${DEFAULT_HOST}}"
DB_PORT="${DB_PORT:-${DEFAULT_PORT}}"
DB_NAME="${DB_NAME:-${DEFAULT_DB}}"
DB_USER="${DB_ADMIN_USER:-${DB_MIGRATION_USER:-}}"
DB_PASSWORD="${DB_ADMIN_PASSWORD:-${DB_MIGRATION_PASSWORD:-}}"
OUTPUT_DIR="${BACKUP_DIR:-${DEFAULT_OUTPUT_DIR}}"
PRUNE_DAYS=""
LOCK_DIR=""
TEMP_FILE=""

# Usage banner
usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Safely creates a PostgreSQL custom-format backup (.pgdump) with SHA-256 checksum.

Options:
  --host <host>          Database server host (or set DB_HOST, default: ${DEFAULT_HOST})
  --port <port>          Database server port (or set DB_PORT, default: ${DEFAULT_PORT})
  --dbname <name>        Database name to backup (or set DB_NAME, default: ${DEFAULT_DB})
  --user <user>          Database role (or set DB_ADMIN_USER / DB_MIGRATION_USER)
  --output-dir <path>    Destination backup directory (or set BACKUP_DIR, default: ${DEFAULT_OUTPUT_DIR})
  --prune-days <days>    Optional: Purge valid backups older than N days (requires explicit integer)
  -h, --help             Display this help message and exit

Environment Variables:
  DB_HOST, DB_PORT, DB_NAME, DB_ADMIN_USER, DB_ADMIN_PASSWORD,
  DB_MIGRATION_USER, DB_MIGRATION_PASSWORD, BACKUP_DIR

Security Notes:
  - Database passwords are never accepted via command line arguments.
  - Passwords must be provided via DB_ADMIN_PASSWORD, DB_MIGRATION_PASSWORD, or PGPASSWORD.
  - Backup files are created with mode 0600 (owner read/write only).
  - SHA-256 checksums are automatically written to <backup_file>.sha256.
EOF
}

# Parse CLI arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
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
    --dbname)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --dbname" >&2; exit 1; }
      DB_NAME="$2"
      shift 2
      ;;
    --user)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --user" >&2; exit 1; }
      DB_USER="$2"
      shift 2
      ;;
    --output-dir)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --output-dir" >&2; exit 1; }
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --prune-days)
      [[ $# -lt 2 ]] && { echo "[ERROR] Missing value for --prune-days" >&2; exit 1; }
      PRUNE_DAYS="$2"
      shift 2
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

# Cleanup hook on termination
cleanup() {
  local exit_code=$?
  # Remove temporary unpromoted backup file if present
  if [[ -n "${TEMP_FILE}" && -f "${TEMP_FILE}" ]]; then
    rm -f "${TEMP_FILE}" 2>/dev/null || true
  fi
  # Release lock directory
  if [[ -n "${LOCK_DIR}" && -d "${LOCK_DIR}" ]]; then
    rm -rf "${LOCK_DIR}" 2>/dev/null || true
  fi
  # Scrub sensitive PostgreSQL environment variable
  unset PGPASSWORD || true
  exit "${exit_code}"
}
trap cleanup EXIT INT TERM HUP

# 1. Validate required database configuration
if [[ -z "${DB_USER}" ]]; then
  echo "[ERROR] Database user is required. Provide --user or set DB_ADMIN_USER / DB_MIGRATION_USER." >&2
  exit 1
fi

if [[ -z "${DB_NAME}" ]]; then
  echo "[ERROR] Database name is required. Provide --dbname or set DB_NAME." >&2
  exit 1
fi

# 2. Verify pg_dump utility is installed
if ! command -v pg_dump >/dev/null 2>&1; then
  echo "[ERROR] 'pg_dump' utility not found on PATH. Ensure PostgreSQL client tools are installed." >&2
  exit 1
fi

# 3. Verify SHA-256 tool is available
SHA256_CMD=""
if command -v sha256sum >/dev/null 2>&1; then
  SHA256_CMD="sha256sum"
elif command -v shasum >/dev/null 2>&1; then
  SHA256_CMD="shasum -a 256"
elif command -v openssl >/dev/null 2>&1; then
  SHA256_CMD="openssl dgst -sha256"
else
  echo "[ERROR] Neither 'sha256sum', 'shasum', nor 'openssl' found for checksum generation." >&2
  exit 1
fi

# 4. Ensure destination directory exists and enforce restrictive permissions
if [[ ! -d "${OUTPUT_DIR}" ]]; then
  mkdir -p "${OUTPUT_DIR}" 2>/dev/null || {
    echo "[ERROR] Failed to create backup directory: ${OUTPUT_DIR}" >&2
    exit 1
  }
fi
chmod 700 "${OUTPUT_DIR}" 2>/dev/null || true

# 5. Prevent concurrent backup executions using an atomic lock directory
LOCK_DIR="${OUTPUT_DIR}/.backup_${DB_NAME}.lock"
if ! mkdir "${LOCK_DIR}" 2>/dev/null; then
  LOCK_PID=""
  if [[ -f "${LOCK_DIR}/pid" ]]; then
    LOCK_PID="$(cat "${LOCK_DIR}/pid" 2>/dev/null || echo "unknown")"
  fi
  echo "[ERROR] Another backup operation for database '${DB_NAME}' is currently in progress (Lock PID: ${LOCK_PID})." >&2
  echo "[ERROR] If this is a stale lock from an aborted process, remove '${LOCK_DIR}' after verifying no pg_dump process is running." >&2
  LOCK_DIR="" # Prevent trap from removing another process's lock
  exit 1
fi
echo "$$" > "${LOCK_DIR}/pid"
date -u +"%Y-%m-%dT%H:%M:%SZ" > "${LOCK_DIR}/created_at"

# 6. Construct artifact names
TIMESTAMP="$(date -u +"%Y%m%d_%H%M%SZ")"
FINAL_BASENAME="${DB_NAME}_${TIMESTAMP}.pgdump"
FINAL_FILE="${OUTPUT_DIR}/${FINAL_BASENAME}"
FINAL_SHA_FILE="${FINAL_FILE}.sha256"
TEMP_FILE="${OUTPUT_DIR}/${FINAL_BASENAME}.tmp.$$"

echo "[INFO] Starting PostgreSQL backup for '${DB_NAME}'..."
echo "[INFO] Target Host: ${DB_HOST}:${DB_PORT}"
echo "[INFO] Database User: ${DB_USER}"
echo "[INFO] Output Format: Custom format (compressed with metadata TOC)"

# 7. Execute pg_dump using standard PostgreSQL environment variables
# Pass credentials exclusively via PGPASSWORD to prevent exposure in process table (ps aux)
export PGHOST="${DB_HOST}"
export PGPORT="${DB_PORT}"
export PGDATABASE="${DB_NAME}"
export PGUSER="${DB_USER}"
if [[ -n "${DB_PASSWORD}" ]]; then
  export PGPASSWORD="${DB_PASSWORD}"
fi

# Run pg_dump into temporary file
if ! pg_dump -F c -b -f "${TEMP_FILE}"; then
  echo "[ERROR] pg_dump failed with non-zero exit status." >&2
  # Existing backups are untouched because TEMP_FILE has not been promoted
  exit 1
fi

# Validate that the backup file exists and is non-empty
if [[ ! -s "${TEMP_FILE}" ]]; then
  echo "[ERROR] pg_dump produced an empty or missing backup file." >&2
  exit 1
fi

# 8. Atomically promote temporary file to final artifact
mv "${TEMP_FILE}" "${FINAL_FILE}"
TEMP_FILE="" # Clear variable so trap does not attempt deletion
chmod 600 "${FINAL_FILE}" 2>/dev/null || true

# 9. Generate SHA-256 checksum
# Write checksum formatted relative to output directory for portability
(
  cd "${OUTPUT_DIR}"
  if [[ "${SHA256_CMD}" == "sha256sum" || "${SHA256_CMD}" == "shasum -a 256" ]]; then
    ${SHA256_CMD} "${FINAL_BASENAME}" > "${FINAL_BASENAME}.sha256"
  else
    # openssl dgst fallback formatting: <hash>  <filename>
    HASH_VAL="$(openssl dgst -sha256 "${FINAL_BASENAME}" | awk '{print $NF}')"
    echo "${HASH_VAL}  ${FINAL_BASENAME}" > "${FINAL_BASENAME}.sha256"
  fi
  chmod 600 "${FINAL_BASENAME}.sha256" 2>/dev/null || true
)

FILE_SIZE="$(wc -c < "${FINAL_FILE}" | tr -d ' ')"

echo "[SUCCESS] Backup completed successfully."
echo "[INFO] Artifact: ${FINAL_FILE}"
echo "[INFO] Checksum File: ${FINAL_SHA_FILE}"
echo "[INFO] Size: ${FILE_SIZE} bytes"

# 10. Optional retention pruning (requires explicit --prune-days flag)
if [[ -n "${PRUNE_DAYS}" ]]; then
  if ! [[ "${PRUNE_DAYS}" =~ ^[1-9][0-9]*$ ]]; then
    echo "[WARNING] --prune-days must be a positive integer. Skipping backup pruning." >&2
  else
    echo "[INFO] Pruning backups older than ${PRUNE_DAYS} days for database '${DB_NAME}'..."
    # Find matching .pgdump files older than specified days
    # Guard against accidental deletion by restricting pattern to exact DB_NAME prefix
    while IFS= read -r old_file; do
      if [[ -f "${old_file}" ]]; then
        echo "[PRUNE] Removing expired backup: ${old_file}"
        rm -f "${old_file}" "${old_file}.sha256" 2>/dev/null || true
      fi
    done < <(find "${OUTPUT_DIR}" -maxdepth 1 -type f -name "${DB_NAME}_*.pgdump" -mtime +"${PRUNE_DAYS}" 2>/dev/null || true)
  fi
fi

exit 0
