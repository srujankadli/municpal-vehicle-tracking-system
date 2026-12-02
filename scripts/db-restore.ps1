<#
.SYNOPSIS
    Smart Municipal Waste Management Platform - Database Restore Script (PowerShell)
.DESCRIPTION
    Safely validates checksum and restores a PostgreSQL custom-format backup (.pgdump) using pg_restore.
    Strict safety: Never defaults to active application database; verifies checksums.
#>

[CmdletBinding()]
param(
    [string]$BackupFile,

    [string]$TargetDb,

    [string]$HostName,

    [string]$Port,

    [string]$User,

    [switch]$ForceDestructiveOverwrite,

    [switch]$Force,

    [switch]$VerifyOnly,

    [switch]$Help,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$RemainingArgs
)

if ($Help) {
    Write-Output "Usage: db-restore.ps1 --backup-file <path> --target-db <name> [OPTIONS]"
    Write-Output "Safely validates checksum and restores a PostgreSQL custom-format backup (.pgdump)."
    exit 0
}

# Parse POSIX-style CLI flags from remaining arguments if provided
if ($RemainingArgs) {
    for ($i = 0; $i -lt $RemainingArgs.Count; $i++) {
        $arg = $RemainingArgs[$i]
        switch ($arg) {
            '--backup-file' { if ($i + 1 -lt $RemainingArgs.Count) { $BackupFile = $RemainingArgs[++$i] } }
            '--target-db' { if ($i + 1 -lt $RemainingArgs.Count) { $TargetDb = $RemainingArgs[++$i] } }
            '--host' { if ($i + 1 -lt $RemainingArgs.Count) { $HostName = $RemainingArgs[++$i] } }
            '--port' { if ($i + 1 -lt $RemainingArgs.Count) { $Port = $RemainingArgs[++$i] } }
            '--user' { if ($i + 1 -lt $RemainingArgs.Count) { $User = $RemainingArgs[++$i] } }
            '--force-destructive-overwrite' { $ForceDestructiveOverwrite = $true }
            '--force' { $Force = $true }
            '--verify-only' { $VerifyOnly = $true }
            '-h' {
                Write-Output "Usage: db-restore.ps1 --backup-file <path> --target-db <name> [OPTIONS]"
                Write-Output "Safely validates checksum and restores a PostgreSQL custom-format backup (.pgdump)."
                exit 0
            }
            '--help' {
                Write-Output "Usage: db-restore.ps1 --backup-file <path> --target-db <name> [OPTIONS]"
                Write-Output "Safely validates checksum and restores a PostgreSQL custom-format backup (.pgdump)."
                exit 0
            }
            default {
                if ($arg -match '^--') {
                    [Console]::Error.WriteLine("[ERROR] Unknown option: $arg")
                    exit 1
                }
            }
        }
    }
}

# Default values
$DefaultHost = "localhost"
$DefaultPort = "5432"
$ActiveAppDb = "waste_management_dev"

if (-not $PSBoundParameters.ContainsKey('HostName')) {
    $HostName = if (Test-Path env:DB_HOST) { $env:DB_HOST } else { $DefaultHost }
}
if (-not $PSBoundParameters.ContainsKey('Port')) {
    $Port = if (Test-Path env:DB_PORT) { $env:DB_PORT } else { $DefaultPort }
}
if (-not $PSBoundParameters.ContainsKey('TargetDb')) {
    $TargetDb = if (Test-Path env:RESTORE_TARGET_DB) { $env:RESTORE_TARGET_DB } else { "" }
}
if (-not $PSBoundParameters.ContainsKey('User')) {
    $User = if ($env:DB_ADMIN_USER) { $env:DB_ADMIN_USER } elseif ($env:DB_MIGRATION_USER) { $env:DB_MIGRATION_USER } else { "" }
}
$Password = if ($env:DB_ADMIN_PASSWORD) { $env:DB_ADMIN_PASSWORD } elseif ($env:DB_MIGRATION_PASSWORD) { $env:DB_MIGRATION_PASSWORD } elseif ($env:PGPASSWORD) { $env:PGPASSWORD } else { "" }

try {
    # 1. Validate required parameters
    if ([string]::IsNullOrWhiteSpace($BackupFile)) {
        [Console]::Error.WriteLine("[ERROR] --backup-file is required. Specify the path to the .pgdump artifact.")
        exit 1
    }

    if (-not $VerifyOnly -and [string]::IsNullOrWhiteSpace($TargetDb)) {
        [Console]::Error.WriteLine("[ERROR] --target-db is required. You must explicitly specify the destination database.")
        [Console]::Error.WriteLine("[ERROR] Safety invariant: Restoring without an explicit target database name is prohibited.")
        exit 1
    }

    # 2. Validate backup artifact existence and non-zero size
    if (-not (Test-Path -Path $BackupFile -PathType Leaf)) {
        [Console]::Error.WriteLine("[ERROR] Backup artifact does not exist: $BackupFile")
        exit 1
    }

    $fileInfo = Get-Item $BackupFile
    if ($fileInfo.Length -le 0) {
        [Console]::Error.WriteLine("[ERROR] Backup artifact is empty (0 bytes): $BackupFile")
        exit 1
    }

    # 3. Check for and validate SHA-256 checksum
    $ChecksumFile = "${BackupFile}.sha256"
    if (-not (Test-Path -Path $ChecksumFile -PathType Leaf)) {
        [Console]::Error.WriteLine("[ERROR] Required SHA-256 checksum file missing: $ChecksumFile")
        [Console]::Error.WriteLine("[ERROR] Restoration is aborted to prevent corrupt or tampered data injection.")
        exit 1
    }

    [Console]::Out.WriteLine("[INFO] Verifying SHA-256 checksum of backup artifact...")
    $checksumRaw = (Get-Content -Path $ChecksumFile -Raw).Trim()
    $expectedHash = ($checksumRaw -split '\s+')[0].ToLower()

    $hashObj = Get-FileHash -Path $BackupFile -Algorithm SHA256
    $actualHash = $hashObj.Hash.ToLower()

    if ($actualHash -ne $expectedHash) {
        [Console]::Error.WriteLine("[CHECKSUM_MISMATCH] SHA-256 verification failed for $BackupFile.")
        [Console]::Error.WriteLine("[CHECKSUM_MISMATCH] The file may be corrupted, truncated, or tampered with.")
        exit 1
    }
    [Console]::Out.WriteLine("[INFO] Checksum verification PASSED.")

    # If verify-only flag is set, stop here
    if ($VerifyOnly) {
        Write-Output "[SUCCESS] Backup artifact and checksum verified successfully. No restore performed."
        exit 0
    }

    # 4. Enforce Target Safety Invariants
    $ActiveDbCheck = if ($env:DB_NAME) { $env:DB_NAME } else { $ActiveAppDb }
    if ($TargetDb -eq $ActiveDbCheck -and -not $ForceDestructiveOverwrite) {
        [Console]::Error.WriteLine("[SAFETY_HALT] Target database '$TargetDb' matches the active application database.")
        [Console]::Error.WriteLine("[SAFETY_HALT] Overwriting the active database is prohibited by default to protect live records.")
        [Console]::Error.WriteLine("[SAFETY_HALT] RECOMMENDED WORKFLOW:")
        [Console]::Error.WriteLine("  1. Restore into a disposable verification database: --target-db waste_restore_verify_$(Get-Date -UFormat %s)")
        [Console]::Error.WriteLine("  2. Run validation queries and integration checks against the restored database.")
        [Console]::Error.WriteLine("  3. If intentional emergency overwrite is required, pass: --force-destructive-overwrite")
        exit 1
    }

    # 5. Verify pg_restore utility
    $pgRestoreCmd = Get-Command "pg_restore" -ErrorAction SilentlyContinue
    if (-not $pgRestoreCmd) {
        [Console]::Error.WriteLine("[ERROR] 'pg_restore' utility not found on PATH. Ensure PostgreSQL client tools are installed.")
        exit 1
    }

    # 6. Verify database user configuration
    if ([string]::IsNullOrWhiteSpace($User)) {
        [Console]::Error.WriteLine("[ERROR] Database user is required. Provide --user or set DB_ADMIN_USER / DB_MIGRATION_USER.")
        exit 1
    }

    # 7. Explicit Target Identification and Confirmation requirement
    Write-Output "[TARGET_IDENTIFICATION] Destination Host: ${HostName}:${Port}"
    Write-Output "[TARGET_IDENTIFICATION] Target Database: '$TargetDb'"
    Write-Output "[TARGET_IDENTIFICATION] Source Artifact: '$BackupFile'"

    if (-not $Force -and -not $ForceDestructiveOverwrite) {
        if ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
            $confirmation = Read-Host "Proceed with database restore into '$TargetDb'? (type 'YES' to confirm)"
            if ($confirmation -ne 'YES') {
                [Console]::Error.WriteLine("[ABORT] Restoration cancelled by operator.")
                exit 1
            }
        } else {
            [Console]::Error.WriteLine("[SAFETY_HALT] Explicit confirmation is required before restoring into '$TargetDb'. Provide -Force or -ForceDestructiveOverwrite.")
            exit 1
        }
    }

    Write-Output "[INFO] Starting PostgreSQL restore..."
    Write-Output "[INFO] Source Artifact: $BackupFile"
    Write-Output "[INFO] Target Host: ${HostName}:${Port}"
    Write-Output "[INFO] Target Database: $TargetDb"
    Write-Output "[INFO] Database User: $User"

    # 8. Execute pg_restore
    $env:PGHOST = $HostName
    $env:PGPORT = "$Port"
    $env:PGDATABASE = $TargetDb
    $env:PGUSER = $User
    if ($Password) {
        $env:PGPASSWORD = $Password
    }

    $restoreOpts = @('--exit-on-error', '--no-owner')
    if ($ForceDestructiveOverwrite) {
        Write-Output "[WARNING] Destructive mode enabled. Existing objects in target database will be dropped if present."
        $restoreOpts += @('--clean', '--if-exists')
    }

    Write-Output "[INFO] Executing pg_restore into '$TargetDb'..."
    & $pgRestoreCmd.Source @restoreOpts -d $TargetDb $BackupFile
    $restoreExitCode = $LASTEXITCODE

    if ($restoreExitCode -ne 0) {
        [Console]::Error.WriteLine("[ERROR] pg_restore failed with a non-zero exit code.")
        [Console]::Error.WriteLine("[ERROR] RECOVERY GUIDANCE:")
        [Console]::Error.WriteLine("  - The target database '$TargetDb' may be in an incomplete or inconsistent state.")
        [Console]::Error.WriteLine("  - Do NOT redirect application traffic to '$TargetDb'.")
        [Console]::Error.WriteLine("  - Inspect PostgreSQL server logs for foreign-key, constraint, or role errors.")
        [Console]::Error.WriteLine("  - Confirm all cluster roles exist by running: npm run db:bootstrap")
        exit 1
    }

    Write-Output "[SUCCESS] Database restoration into '$TargetDb' completed successfully."
    Write-Output "[INFO] Next Recommended Steps:"
    Write-Output "  1. Run readiness query: SELECT count(*) FROM schema_migrations;"
    Write-Output "  2. Validate Row-Level Security: Ensure tenant RLS policies are active on public tables."
    Write-Output "  3. Execute health checks before updating any application connection configurations."

    exit 0
} finally {
    Remove-Item env:\PGPASSWORD -ErrorAction SilentlyContinue
}
