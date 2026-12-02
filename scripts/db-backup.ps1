<#
.SYNOPSIS
    Smart Municipal Waste Management Platform - Database Backup Script (PowerShell)
.DESCRIPTION
    Safely creates a PostgreSQL custom-format backup (.pgdump) with SHA-256 checksum.
    Format: PostgreSQL Custom format (-F c)
    Security: Passwords must be provided via environment variables (DB_ADMIN_PASSWORD,
              DB_MIGRATION_PASSWORD, or PGPASSWORD), never via command line arguments.
#>

[CmdletBinding()]
param(
    [string]$HostName,

    [string]$Port,

    [Alias('database')]
    [string]$DbName,

    [string]$User,

    [string]$OutputDir,

    [string]$PruneDays,

    [switch]$Help,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$RemainingArgs
)

if ($Help) {
    Write-Output "Usage: db-backup.ps1 [OPTIONS]"
    Write-Output "Safely creates a PostgreSQL custom-format backup (.pgdump) with SHA-256 checksum."
    exit 0
}

# Parse POSIX-style CLI flags from remaining arguments if provided
if ($RemainingArgs) {
    for ($i = 0; $i -lt $RemainingArgs.Count; $i++) {
        $arg = $RemainingArgs[$i]
        switch ($arg) {
            '--host' { if ($i + 1 -lt $RemainingArgs.Count) { $HostName = $RemainingArgs[++$i] } }
            '--port' { if ($i + 1 -lt $RemainingArgs.Count) { $Port = $RemainingArgs[++$i] } }
            '--dbname' { if ($i + 1 -lt $RemainingArgs.Count) { $DbName = $RemainingArgs[++$i] } }
            '--database' { if ($i + 1 -lt $RemainingArgs.Count) { $DbName = $RemainingArgs[++$i] } }
            '--user' { if ($i + 1 -lt $RemainingArgs.Count) { $User = $RemainingArgs[++$i] } }
            '--output-dir' { if ($i + 1 -lt $RemainingArgs.Count) { $OutputDir = $RemainingArgs[++$i] } }
            '--prune-days' { if ($i + 1 -lt $RemainingArgs.Count) { $PruneDays = $RemainingArgs[++$i] } }
            '-h' {
                Write-Output "Usage: db-backup.ps1 [OPTIONS]"
                Write-Output "Safely creates a PostgreSQL custom-format backup (.pgdump) with SHA-256 checksum."
                exit 0
            }
            '--help' {
                Write-Output "Usage: db-backup.ps1 [OPTIONS]"
                Write-Output "Safely creates a PostgreSQL custom-format backup (.pgdump) with SHA-256 checksum."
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

# Resolve defaults
$DefaultHost = "localhost"
$DefaultPort = "5432"
$DefaultDb = "waste_management_dev"
$DefaultOutputDir = Join-Path (Split-Path -Parent $PSScriptRoot) "backups"

if (-not $PSBoundParameters.ContainsKey('HostName')) {
    $HostName = if (Test-Path env:DB_HOST) { $env:DB_HOST } else { $DefaultHost }
}
if (-not $PSBoundParameters.ContainsKey('Port')) {
    $Port = if (Test-Path env:DB_PORT) { $env:DB_PORT } else { $DefaultPort }
}
if (-not $PSBoundParameters.ContainsKey('DbName')) {
    $DbName = if (Test-Path env:DB_NAME) { $env:DB_NAME } else { $DefaultDb }
}
if (-not $PSBoundParameters.ContainsKey('User')) {
    $User = if ($env:DB_ADMIN_USER) { $env:DB_ADMIN_USER } elseif ($env:DB_MIGRATION_USER) { $env:DB_MIGRATION_USER } else { "" }
}
if (-not $PSBoundParameters.ContainsKey('OutputDir')) {
    $OutputDir = if ($env:BACKUP_DIR) { $env:BACKUP_DIR } else { $DefaultOutputDir }
}
$Password = if ($env:DB_ADMIN_PASSWORD) { $env:DB_ADMIN_PASSWORD } elseif ($env:DB_MIGRATION_PASSWORD) { $env:DB_MIGRATION_PASSWORD } elseif ($env:PGPASSWORD) { $env:PGPASSWORD } else { "" }

$TempFile = $null
$LockDir = $null
$LockAcquired = $false

try {
    # 1. Validate required database configuration
    if ([string]::IsNullOrWhiteSpace($User)) {
        [Console]::Error.WriteLine("[ERROR] Database user is required. Provide --user or set DB_ADMIN_USER / DB_MIGRATION_USER.")
        exit 1
    }

    if ([string]::IsNullOrWhiteSpace($DbName)) {
        [Console]::Error.WriteLine("[ERROR] Database name is required. Provide --dbname or set DB_NAME.")
        exit 1
    }

    # 2. Verify pg_dump utility is installed
    $pgDumpCmd = Get-Command "pg_dump" -ErrorAction SilentlyContinue
    if (-not $pgDumpCmd) {
        [Console]::Error.WriteLine("[ERROR] 'pg_dump' utility not found on PATH. Ensure PostgreSQL client tools are installed.")
        exit 1
    }

    # 3. Ensure destination directory exists
    if (-not (Test-Path -Path $OutputDir)) {
        try {
            New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
        } catch {
            [Console]::Error.WriteLine("[ERROR] Failed to create backup directory: $OutputDir")
            exit 1
        }
    }

    # 4. Prevent concurrent backup executions using an atomic lock directory
    $LockDir = Join-Path $OutputDir ".backup_${DbName}.lock"
    try {
        New-Item -ItemType Directory -Path $LockDir -ErrorAction Stop | Out-Null
        $LockAcquired = $true
    } catch {
        $lockPid = "unknown"
        $pidFile = Join-Path $LockDir "pid"
        if (Test-Path -Path $pidFile) {
            $lockPid = (Get-Content -Path $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
            if (-not $lockPid) { $lockPid = "unknown" }
        }
        [Console]::Error.WriteLine("[ERROR] Another backup operation for database '$DbName' is currently in progress (Lock PID: $lockPid).")
        [Console]::Error.WriteLine("[ERROR] If this is a stale lock from an aborted process, remove '$LockDir' after verifying no pg_dump process is running.")
        exit 1
    }

    Set-Content -Path (Join-Path $LockDir "pid") -Value "$PID"
    Set-Content -Path (Join-Path $LockDir "created_at") -Value ([DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ"))

    # 5. Construct artifact names
    $Timestamp = [DateTime]::UtcNow.ToString("yyyyMMdd_HHmmssZ")
    $FinalBasename = "${DbName}_${Timestamp}.pgdump"
    $FinalFile = Join-Path $OutputDir $FinalBasename
    $FinalShaFile = "${FinalFile}.sha256"
    $TempFile = Join-Path $OutputDir "${FinalBasename}.tmp.$PID"

    Write-Output "[INFO] Starting PostgreSQL backup for '$DbName'..."
    Write-Output "[INFO] Target Host: ${HostName}:${Port}"
    Write-Output "[INFO] Database User: $User"
    Write-Output "[INFO] Output Format: Custom format (compressed with metadata TOC)"

    # 6. Set environment variables for pg_dump
    $env:PGHOST = $HostName
    $env:PGPORT = "$Port"
    $env:PGDATABASE = $DbName
    $env:PGUSER = $User
    if ($Password) {
        $env:PGPASSWORD = $Password
    }

    # Execute pg_dump into temporary file
    & $pgDumpCmd.Source -F c -b -f $TempFile
    $dumpExitCode = $LASTEXITCODE

    if ($dumpExitCode -ne 0) {
        [Console]::Error.WriteLine("[ERROR] pg_dump failed with non-zero exit status.")
        exit 1
    }

    # Validate that backup artifact exists and is non-empty
    if (-not (Test-Path -Path $TempFile) -or (Get-Item $TempFile).Length -le 0) {
        [Console]::Error.WriteLine("[ERROR] pg_dump produced an empty or missing backup file.")
        exit 1
    }

    # 7. Atomically promote temporary file to final artifact
    Move-Item -Path $TempFile -Destination $FinalFile -Force
    $TempFile = $null # Clear so cleanup does not attempt removal

    # 8. Generate SHA-256 checksum
    $hashObj = Get-FileHash -Path $FinalFile -Algorithm SHA256
    $hashLower = $hashObj.Hash.ToLower()
    $shaContent = "$hashLower  $FinalBasename`n"
    [System.IO.File]::WriteAllText($FinalShaFile, $shaContent, [System.Text.Encoding]::UTF8)

    $fileSize = (Get-Item $FinalFile).Length

    Write-Output "[SUCCESS] Backup completed successfully."
    Write-Output "[INFO] Artifact: $FinalFile"
    Write-Output "[INFO] Checksum File: $FinalShaFile"
    Write-Output "[INFO] Size: $fileSize bytes"

    # 9. Optional retention pruning
    if ($PruneDays) {
        if ($PruneDays -notmatch '^[1-9][0-9]*$') {
            [Console]::Error.WriteLine("[WARNING] --prune-days must be a positive integer. Skipping backup pruning.")
        } else {
            $daysInt = [int]$PruneDays
            Write-Output "[INFO] Pruning backups older than $daysInt days for database '$DbName'..."
            $cutoff = (Get-Date).AddDays(-$daysInt)
            Get-ChildItem -Path $OutputDir -Filter "${DbName}_*.pgdump" -File | Where-Object { $_.LastWriteTime -lt $cutoff } | ForEach-Object {
                Write-Output "[PRUNE] Removing expired backup: $($_.FullName)"
                Remove-Item -Path $_.FullName -Force -ErrorAction SilentlyContinue
                $shaToDelete = "$($_.FullName).sha256"
                if (Test-Path -Path $shaToDelete) {
                    Remove-Item -Path $shaToDelete -Force -ErrorAction SilentlyContinue
                }
            }
        }
    }

    exit 0
} finally {
    if ($TempFile -and (Test-Path -Path $TempFile)) {
        Remove-Item -Path $TempFile -Force -ErrorAction SilentlyContinue
    }
    if ($LockAcquired -and $LockDir -and (Test-Path -Path $LockDir)) {
        Remove-Item -Path $LockDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    Remove-Item env:\PGPASSWORD -ErrorAction SilentlyContinue
}
