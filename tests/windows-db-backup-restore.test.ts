import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const scriptDir = path.resolve(__dirname, '../scripts');
const backupScriptPs1 = path.join(scriptDir, 'db-backup.ps1');
const restoreScriptPs1 = path.join(scriptDir, 'db-restore.ps1');
const testTmpDir = path.resolve(__dirname, 'tmp_windows_backup_restore_test');

// Helper to run powershell script with mock PATH and environment overrides
function runPs1Script(
  scriptPath: string,
  args: string[],
  envOverrides: Record<string, string> = {},
  mockBinDir?: string
) {
  const currentPath = process.env.PATH || '';
  const effectivePath = mockBinDir ? `${mockBinDir}${path.delimiter}${currentPath}` : currentPath;

  return spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      ...args,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: effectivePath,
        ...envOverrides,
      },
    }
  );
}

describe('Phase 9K.30B: Windows Native PowerShell Database Backup and Restore Script Validation', () => {
  let mockBinDir: string;
  let testBackupsDir: string;

  before(() => {
    if (fs.existsSync(testTmpDir)) {
      fs.rmSync(testTmpDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testTmpDir, { recursive: true });

    mockBinDir = path.join(testTmpDir, 'mock_bin');
    testBackupsDir = path.join(testTmpDir, 'backups');
    fs.mkdirSync(mockBinDir, { recursive: true });
    fs.mkdirSync(testBackupsDir, { recursive: true });

    // 1. Create a successful mock pg_dump.cmd
    const mockPgDumpPath = path.join(mockBinDir, 'pg_dump.cmd');
    fs.writeFileSync(
      mockPgDumpPath,
      `@echo off
if "%MOCK_PG_DUMP_FAIL%"=="1" (
  echo simulated pg_dump network failure 1>&2
  exit /b 1
)

set "OUT_FILE="
:parse_loop
if "%~1"=="" goto after_parse
if "%~1"=="-f" (
  set "OUT_FILE=%~2"
  shift
  shift
  goto parse_loop
)
shift
goto parse_loop

:after_parse
if "%OUT_FILE%"=="" (
  echo mock pg_dump error: no output file 1>&2
  exit /b 1
)

if "%MOCK_PG_DUMP_EMPTY%"=="1" (
  type nul > "%OUT_FILE%"
  exit /b 0
)

echo PGDMP_MOCK_SCHEMA_AND_DATA_TOC_HEADER > "%OUT_FILE%"
exit /b 0
`
    );

    // 2. Create a mock pg_restore.cmd
    const mockPgRestorePath = path.join(mockBinDir, 'pg_restore.cmd');
    fs.writeFileSync(
      mockPgRestorePath,
      `@echo off
if not "%MOCK_PG_RESTORE_ARG_LOG%"=="" (
  echo %* > "%MOCK_PG_RESTORE_ARG_LOG%"
)

if "%MOCK_PG_RESTORE_FAIL%"=="1" (
  echo simulated pg_restore SQL syntax or relation error 1>&2
  exit /b 1
)

exit /b 0
`
    );
  });

  after(() => {
    if (fs.existsSync(testTmpDir)) {
      fs.rmSync(testTmpDir, { recursive: true, force: true });
    }
  });

  describe('1. Missing Required Configuration', () => {
    it('backup rejects execution when DB_USER is missing', () => {
      const res = runPs1Script(
        backupScriptPs1,
        [],
        { DB_ADMIN_USER: '', DB_MIGRATION_USER: '', DB_NAME: 'test_db' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Database user is required/);
    });

    it('backup rejects execution when DB_NAME is empty', () => {
      const res = runPs1Script(
        backupScriptPs1,
        ['-DbName', ''],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Database name is required/);
    });

    it('restore rejects execution when -BackupFile is omitted', () => {
      const res = runPs1Script(
        restoreScriptPs1,
        ['-TargetDb', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /--backup-file is required/);
    });

    it('restore rejects execution when -TargetDb is omitted', () => {
      const dummyFile = path.join(testTmpDir, 'dummy.pgdump');
      fs.writeFileSync(dummyFile, 'dummy');
      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', dummyFile],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /--target-db is required/);
    });
  });

  describe('2. Missing Tools on PATH', () => {
    it('backup fails clearly when pg_dump is missing from PATH', () => {
      const res = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'test_db', '-User', 'waste_dba_admin'],
        {}
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /'pg_dump' utility not found on PATH/);
    });

    it('restore fails clearly when pg_restore is missing from PATH', () => {
      const validDummy = path.join(testTmpDir, 'tool_check.pgdump');
      const validSha = path.join(testTmpDir, 'tool_check.pgdump.sha256');
      fs.writeFileSync(validDummy, 'content');
      const hash = spawnSync('powershell.exe', ['-Command', `(Get-FileHash -Path '${validDummy}' -Algorithm SHA256).Hash.ToLower()`], { encoding: 'utf8' }).stdout.trim();
      fs.writeFileSync(validSha, `${hash}  tool_check.pgdump\n`);

      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', validDummy, '-TargetDb', 'verify_db', '-Force', '-User', 'waste_dba_admin'],
        {}
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /'pg_restore' utility not found on PATH/);
    });
  });

  describe('3. Missing or Invalid Backup Artifact', () => {
    it('restore fails immediately if the specified backup file does not exist', () => {
      const nonExistent = path.join(testTmpDir, 'non_existent.pgdump');
      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', nonExistent, '-TargetDb', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Backup artifact does not exist/);
    });

    it('restore fails immediately if the backup file is 0 bytes', () => {
      const emptyFile = path.join(testTmpDir, 'empty.pgdump');
      fs.writeFileSync(emptyFile, '');
      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', emptyFile, '-TargetDb', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Backup artifact is empty \(0 bytes\)/);
    });
  });

  describe('4. Missing Checksum and Checksum Mismatch', () => {
    it('restore rejects backup if .sha256 checksum file is missing', () => {
      const validDummy = path.join(testTmpDir, 'valid_no_sha.pgdump');
      fs.writeFileSync(validDummy, 'valid mock content');
      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', validDummy, '-TargetDb', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Required SHA-256 checksum file missing/);
    });

    it('restore rejects backup if SHA-256 checksum does not match artifact', () => {
      const tamperedFile = path.join(testTmpDir, 'tampered.pgdump');
      const tamperedSha = path.join(testTmpDir, 'tampered.pgdump.sha256');
      fs.writeFileSync(tamperedFile, 'original content');
      fs.writeFileSync(tamperedSha, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  tampered.pgdump\n');

      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', tamperedFile, '-TargetDb', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /\[CHECKSUM_MISMATCH\]/);
    });

    it('verify-only validates checksum and exits 0 without restoring', () => {
      const validDummy = path.join(testTmpDir, 'verify_only.pgdump');
      const validSha = path.join(testTmpDir, 'verify_only.pgdump.sha256');
      fs.writeFileSync(validDummy, 'verification content');
      const hash = spawnSync('powershell.exe', ['-Command', `(Get-FileHash -Path '${validDummy}' -Algorithm SHA256).Hash.ToLower()`], { encoding: 'utf8' }).stdout.trim();
      fs.writeFileSync(validSha, `${hash}  verify_only.pgdump\n`);

      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', validDummy, '-VerifyOnly'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 0);
      assert.match(res.stdout, /Checksum verification PASSED/);
      assert.match(res.stdout, /No restore performed/);
    });
  });

  describe('5. Failed Backup Command Handling', () => {
    it('cleans up temporary file and lock directory when pg_dump fails', () => {
      const res = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'fail_test_db', '-OutputDir', testBackupsDir],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_DUMP_FAIL: '1',
        },
        mockBinDir
      );

      assert.equal(res.status, 1);
      assert.match(res.stderr, /pg_dump failed with non-zero exit status/);

      // Verify no dangling .tmp files remain
      const files = fs.readdirSync(testBackupsDir);
      const tmpFiles = files.filter((f) => f.includes('.tmp.'));
      assert.equal(tmpFiles.length, 0);

      // Verify lock directory was released
      const lockDir = path.join(testBackupsDir, '.backup_fail_test_db.lock');
      assert.equal(fs.existsSync(lockDir), false);
    });

    it('rejects backup if pg_dump produces an empty 0-byte file', () => {
      const res = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'empty_test_db', '-OutputDir', testBackupsDir],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_DUMP_EMPTY: '1',
        },
        mockBinDir
      );

      assert.equal(res.status, 1);
      assert.match(res.stderr, /pg_dump produced an empty or missing backup file/);
    });
  });

  describe('6. Target Identification & Confirmation Safety', () => {
    it('displays target identification and refuses unconfirmed non-interactive restore', () => {
      // Create valid backup
      const bRes = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'confirm_source', '-OutputDir', testBackupsDir],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(bRes.status, 0);

      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('confirm_source') && f.endsWith('.pgdump'));
      const artifactPath = path.join(testBackupsDir, files[0]);

      // Attempt non-interactive restore without -Force or -ForceDestructiveOverwrite
      const rRes = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', artifactPath, '-TargetDb', 'confirm_target_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );

      assert.equal(rRes.status, 1);
      assert.match(rRes.stdout, /\[TARGET_IDENTIFICATION\] Destination Host:/);
      assert.match(rRes.stdout, /\[TARGET_IDENTIFICATION\] Target Database: 'confirm_target_db'/);
      assert.match(rRes.stderr, /Explicit confirmation is required before restoring into 'confirm_target_db'/);
    });

    it('rejects restoring into active application database without destructive flag', () => {
      // Create valid backup artifact
      const bRes = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'waste_management_dev', '-OutputDir', testBackupsDir],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(bRes.status, 0);

      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('waste_management_dev') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);

      // Attempt to restore into 'waste_management_dev' without -ForceDestructiveOverwrite
      const rRes = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', artifact, '-TargetDb', 'waste_management_dev', '-Force'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );

      assert.equal(rRes.status, 1);
      assert.match(rRes.stderr, /\[SAFETY_HALT\]/);
      assert.match(rRes.stderr, /matches the active application database/);
      assert.match(rRes.stderr, /Overwriting the active database is prohibited by default/);
    });

    it('permits restore into active DB when -ForceDestructiveOverwrite is provided', () => {
      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('waste_management_dev') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);
      const argLogFile = path.join(testTmpDir, 'restore_args.log');

      const rRes = runPs1Script(
        restoreScriptPs1,
        [
          '-BackupFile', artifact,
          '-TargetDb', 'waste_management_dev',
          '-ForceDestructiveOverwrite',
        ],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_RESTORE_ARG_LOG: argLogFile,
        },
        mockBinDir
      );

      assert.equal(rRes.status, 0);
      assert.match(rRes.stdout, /Destructive mode enabled/);
      assert.match(rRes.stdout, /Database restoration into 'waste_management_dev' completed successfully/);

      // Verify that --clean and --if-exists were passed to pg_restore
      const loggedArgs = fs.readFileSync(argLogFile, 'utf8');
      assert.match(loggedArgs, /--clean/);
      assert.match(loggedArgs, /--if-exists/);
    });
  });

  describe('7. Concurrent Backup Execution Handled Safely', () => {
    it('aborts cleanly when an existing lock directory is present', () => {
      const lockDir = path.join(testBackupsDir, '.backup_concurrency_ps1_db.lock');
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(path.join(lockDir, 'pid'), '88888');

      const res = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'concurrency_ps1_db', '-OutputDir', testBackupsDir],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );

      assert.equal(res.status, 1);
      assert.match(res.stderr, /Another backup operation for database 'concurrency_ps1_db' is currently in progress/);
      assert.match(res.stderr, /Lock PID: 88888/);

      fs.rmSync(lockDir, { recursive: true, force: true });
    });
  });

  describe('8. Secrets Absent From Captured Output', () => {
    it('never prints database passwords in stdout or stderr during backup or restore', () => {
      const sensitivePassword = 'HighlySensitivePassword_NeverPrintMe_2026!#$';

      const bRes = runPs1Script(
        backupScriptPs1,
        ['-DbName', 'secret_check_db', '-OutputDir', testBackupsDir],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          DB_ADMIN_PASSWORD: sensitivePassword,
        },
        mockBinDir
      );
      assert.equal(bRes.status, 0);
      assert.equal(bRes.stdout.includes(sensitivePassword), false, 'Password found in backup stdout');
      assert.equal(bRes.stderr.includes(sensitivePassword), false, 'Password found in backup stderr');

      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('secret_check_db') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);

      const rRes = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', artifact, '-TargetDb', 'verify_secret_db', '-Force'],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          DB_ADMIN_PASSWORD: sensitivePassword,
        },
        mockBinDir
      );
      assert.equal(rRes.status, 0);
      assert.equal(rRes.stdout.includes(sensitivePassword), false, 'Password found in restore stdout');
      assert.equal(rRes.stderr.includes(sensitivePassword), false, 'Password found in restore stderr');
    });
  });

  describe('9. Default Mode Does Not Drop Schema', () => {
    it('restoration into a verification database runs without --clean or --if-exists flags', () => {
      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('secret_check_db') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);
      const argLogFile = path.join(testTmpDir, 'default_restore_args.log');

      const res = runPs1Script(
        restoreScriptPs1,
        ['-BackupFile', artifact, '-TargetDb', 'disposable_verify_db', '-Force'],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_RESTORE_ARG_LOG: argLogFile,
        },
        mockBinDir
      );

      assert.equal(res.status, 0);
      assert.match(res.stdout, /Database restoration into 'disposable_verify_db' completed successfully/);

      const loggedArgs = fs.readFileSync(argLogFile, 'utf8');
      assert.equal(loggedArgs.includes('--clean'), false, 'Default restore must not include --clean');
      assert.equal(loggedArgs.includes('--if-exists'), false, 'Default restore must not include --if-exists');
      assert.match(loggedArgs, /--exit-on-error/);
      assert.match(loggedArgs, /--no-owner/);
    });
  });
});
