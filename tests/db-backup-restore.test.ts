import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

// Resolve bash executable
function resolveBashExecutable(): string {
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'bash',
  ];
  for (const candidate of candidates) {
    try {
      const res = spawnSync(candidate, ['-c', 'echo ok'], { encoding: 'utf8' });
      if (res.status === 0 && res.stdout.trim() === 'ok') {
        return candidate;
      }
    } catch {
      // Continue search
    }
  }
  throw new Error('Bash executable not found. Ensure Git Bash or bash is installed.');
}

const bashExe = resolveBashExecutable();
const scriptDir = path.resolve(__dirname, '../scripts');
const backupScript = path.join(scriptDir, 'db-backup.sh');
const restoreScript = path.join(scriptDir, 'db-restore.sh');
const testTmpDir = path.resolve(__dirname, 'tmp_backup_restore_test');

// Helper to run bash script with mock PATH
function runScript(
  scriptPath: string,
  args: string[],
  envOverrides: Record<string, string> = {},
  mockBinDir?: string
) {
  const currentPath = process.env.PATH || '';
  const effectivePath = mockBinDir ? `${mockBinDir}${path.delimiter}${currentPath}` : currentPath;

  return spawnSync(
    bashExe,
    [scriptPath, ...args],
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

// Convert Windows backslashes to forward slashes for bash argument compatibility
function toBashPath(p: string): string {
  return p.replace(/\\/g, '/');
}

describe('Phase 9K.7A: Database Backup and Restore Script Validation', () => {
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

    // 1. Create a successful mock pg_dump
    const mockPgDumpPath = path.join(mockBinDir, 'pg_dump');
    fs.writeFileSync(
      mockPgDumpPath,
      `#!/usr/bin/env bash
# Mock pg_dump writing realistic custom format header bytes
out_file=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -f) out_file="$2"; shift 2 ;;
    *) shift ;;
  esac
done

if [[ -z "$out_file" ]]; then
  echo "mock pg_dump error: no output file" >&2
  exit 1
fi

if [[ "\${MOCK_PG_DUMP_FAIL:-0}" == "1" ]]; then
  echo "simulated pg_dump network failure" >&2
  exit 1
fi

if [[ "\${MOCK_PG_DUMP_EMPTY:-0}" == "1" ]]; then
  touch "$out_file"
  exit 0
fi

# Write simulated PostgreSQL custom-format header (PGDMP) and mock payload
printf "PGDMP\\x01\\x0e\\x00\\x00\\x00MOCK_SCHEMA_AND_DATA_TOC_HEADER" > "$out_file"
exit 0
`,
      { mode: 0o755 }
    );

    // 2. Create a mock pg_restore
    const mockPgRestorePath = path.join(mockBinDir, 'pg_restore');
    fs.writeFileSync(
      mockPgRestorePath,
      `#!/usr/bin/env bash
# Log invoked arguments to a file for assertion
if [[ -n "\${MOCK_PG_RESTORE_ARG_LOG:-}" ]]; then
  echo "$@" > "$MOCK_PG_RESTORE_ARG_LOG"
fi

if [[ "\${MOCK_PG_RESTORE_FAIL:-0}" == "1" ]]; then
  echo "simulated pg_restore SQL syntax or relation error" >&2
  exit 1
fi

exit 0
`,
      { mode: 0o755 }
    );
  });

  after(() => {
    if (fs.existsSync(testTmpDir)) {
      fs.rmSync(testTmpDir, { recursive: true, force: true });
    }
  });

  describe('1. Missing Required Configuration', () => {
    it('backup rejects execution when DB_USER is missing', () => {
      const res = runScript(
        backupScript,
        [],
        { DB_ADMIN_USER: '', DB_MIGRATION_USER: '', DB_NAME: 'test_db' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Database user is required/);
    });

    it('backup rejects execution when DB_NAME is empty', () => {
      const res = runScript(
        backupScript,
        ['--dbname', ''],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Database name is required/);
    });

    it('restore rejects execution when --backup-file is omitted', () => {
      const res = runScript(
        restoreScript,
        ['--target-db', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /--backup-file is required/);
    });

    it('restore rejects execution when --target-db is omitted', () => {
      const dummyFile = path.join(testTmpDir, 'dummy.pgdump');
      fs.writeFileSync(dummyFile, 'dummy');
      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(dummyFile)],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /--target-db is required/);
    });
  });

  describe('2. Missing Backup Artifact', () => {
    it('restore fails immediately if the specified backup file does not exist', () => {
      const nonExistent = path.join(testTmpDir, 'non_existent.pgdump');
      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(nonExistent), '--target-db', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /Backup artifact does not exist/);
    });
  });

  describe('3. Empty or Invalid Backup Artifact', () => {
    it('restore fails immediately if the backup file is 0 bytes', () => {
      const emptyFile = path.join(testTmpDir, 'empty.pgdump');
      fs.writeFileSync(emptyFile, '');
      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(emptyFile), '--target-db', 'verify_db'],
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
      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(validDummy), '--target-db', 'verify_db'],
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

      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(tamperedFile), '--target-db', 'verify_db'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(res.status, 1);
      assert.match(res.stderr, /\[CHECKSUM_MISMATCH\]/);
    });
  });

  describe('5. Failed Backup Command Handling', () => {
    it('cleans up temporary file and lock directory when pg_dump fails', () => {
      const res = runScript(
        backupScript,
        ['--dbname', 'fail_test_db', '--output-dir', toBashPath(testBackupsDir)],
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
      const res = runScript(
        backupScript,
        ['--dbname', 'empty_test_db', '--output-dir', toBashPath(testBackupsDir)],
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

  describe('6. Failed Restore Command Handling', () => {
    it('outputs clear recovery guidance when pg_restore fails', () => {
      // First create a genuine backup using the backup script
      const bRes = runScript(
        backupScript,
        ['--dbname', 'restore_fail_source', '--output-dir', toBashPath(testBackupsDir)],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(bRes.status, 0);

      // Find created artifact
      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('restore_fail_source') && f.endsWith('.pgdump'));
      assert.ok(files.length > 0);
      const artifactPath = path.join(testBackupsDir, files[0]);

      // Execute restore with mock pg_restore failure
      const rRes = runScript(
        restoreScript,
        ['--backup-file', toBashPath(artifactPath), '--target-db', 'restore_fail_dest'],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_RESTORE_FAIL: '1',
        },
        mockBinDir
      );

      assert.equal(rRes.status, 1);
      assert.match(rRes.stderr, /pg_restore failed with a non-zero exit code/);
      assert.match(rRes.stderr, /RECOVERY GUIDANCE/);
      assert.match(rRes.stderr, /Do NOT redirect application traffic/);
    });
  });

  describe('7. Existing Valid Backup Preserved When New Backup Fails', () => {
    it('does not delete or corrupt existing backups when a subsequent backup fails', () => {
      // 1. Create initial valid backup
      const firstRun = runScript(
        backupScript,
        ['--dbname', 'preserve_db', '--output-dir', toBashPath(testBackupsDir)],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(firstRun.status, 0);

      const filesBefore = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('preserve_db') && f.endsWith('.pgdump'));
      assert.ok(filesBefore.length >= 1);
      const existingArtifact = path.join(testBackupsDir, filesBefore[0]);
      const initialContent = fs.readFileSync(existingArtifact);
      const initialSha = fs.readFileSync(`${existingArtifact}.sha256`, 'utf8');

      // 2. Trigger a failed backup on the same database
      const secondRun = runScript(
        backupScript,
        ['--dbname', 'preserve_db', '--output-dir', toBashPath(testBackupsDir)],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_DUMP_FAIL: '1',
        },
        mockBinDir
      );
      assert.equal(secondRun.status, 1);

      // 3. Confirm original file and checksum are completely intact
      assert.ok(fs.existsSync(existingArtifact));
      const contentAfter = fs.readFileSync(existingArtifact);
      const shaAfter = fs.readFileSync(`${existingArtifact}.sha256`, 'utf8');

      assert.deepEqual(contentAfter, initialContent);
      assert.equal(shaAfter, initialSha);
    });
  });

  describe('8. Unsafe Restore Target Rejected by Default', () => {
    it('rejects restoring into active application database without destructive flag', () => {
      // Create valid backup artifact
      const bRes = runScript(
        backupScript,
        ['--dbname', 'waste_management_dev', '--output-dir', toBashPath(testBackupsDir)],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );
      assert.equal(bRes.status, 0);

      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('waste_management_dev') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);

      // Attempt to restore into 'waste_management_dev' without --force-destructive-overwrite
      const rRes = runScript(
        restoreScript,
        ['--backup-file', toBashPath(artifact), '--target-db', 'waste_management_dev'],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );

      assert.equal(rRes.status, 1);
      assert.match(rRes.stderr, /\[SAFETY_HALT\]/);
      assert.match(rRes.stderr, /matches the active application database/);
      assert.match(rRes.stderr, /Overwriting the active database is prohibited by default/);
    });
  });

  describe('9. Destructive Restore Allowed Only With Explicit Opt-In', () => {
    it('permits restore into active DB when --force-destructive-overwrite is provided', () => {
      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('waste_management_dev') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);
      const argLogFile = path.join(testTmpDir, 'restore_args.log');

      const rRes = runScript(
        restoreScript,
        [
          '--backup-file', toBashPath(artifact),
          '--target-db', 'waste_management_dev',
          '--force-destructive-overwrite',
        ],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_RESTORE_ARG_LOG: toBashPath(argLogFile),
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

  describe('10. Concurrent Backup Execution Handled Safely', () => {
    it('aborts cleanly when an existing lock directory is present', () => {
      const lockDir = path.join(testBackupsDir, '.backup_concurrency_db.lock');
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(path.join(lockDir, 'pid'), '99999');

      const res = runScript(
        backupScript,
        ['--dbname', 'concurrency_db', '--output-dir', toBashPath(testBackupsDir)],
        { DB_ADMIN_USER: 'waste_dba_admin' },
        mockBinDir
      );

      assert.equal(res.status, 1);
      assert.match(res.stderr, /Another backup operation for database 'concurrency_db' is currently in progress/);
      assert.match(res.stderr, /Lock PID: 99999/);

      // Clean up manually created lock
      fs.rmSync(lockDir, { recursive: true, force: true });
    });
  });

  describe('11. Secrets Absent From Captured Output', () => {
    it('never prints database passwords in stdout or stderr during backup or restore', () => {
      const sensitivePassword = 'HighlySensitivePassword_NeverPrintMe_2026!#$';

      const bRes = runScript(
        backupScript,
        ['--dbname', 'secret_check_db', '--output-dir', toBashPath(testBackupsDir)],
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

      const rRes = runScript(
        restoreScript,
        ['--backup-file', toBashPath(artifact), '--target-db', 'verify_secret_db'],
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

  describe('12. No Database/Schema Deletion Occurs in Default Mode', () => {
    it('restoration into a verification database runs without --clean or --if-exists flags', () => {
      const files = fs.readdirSync(testBackupsDir).filter((f) => f.startsWith('secret_check_db') && f.endsWith('.pgdump'));
      const artifact = path.join(testBackupsDir, files[0]);
      const argLogFile = path.join(testTmpDir, 'default_restore_args.log');

      const res = runScript(
        restoreScript,
        ['--backup-file', toBashPath(artifact), '--target-db', 'disposable_verify_db'],
        {
          DB_ADMIN_USER: 'waste_dba_admin',
          MOCK_PG_RESTORE_ARG_LOG: toBashPath(argLogFile),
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
