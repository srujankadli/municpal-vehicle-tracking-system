import fs from 'fs';
import path from 'path';
import { migrationPool } from './pool';

/**
 * Dedicated PostgreSQL 32-bit advisory lock key for schema migrations.
 * Prevents concurrent execution of DDL migrations across multiple cluster instances/pods.
 */
export const MIGRATION_ADVISORY_LOCK_ID = 987654321;

/**
 * Executes pending database migrations in forward-only sequence.
 *
 * DESIGN CONSTRAINTS & RECOVERY:
 * - Migrations are strictly forward-only (append-only) to protect ledger invariants.
 * - Destructive down-migrations are intentionally prohibited. Corrections are performed
 *   via compensating forward migrations.
 * - Concurrency is serialized via PostgreSQL session-level advisory locking.
 */
export async function runMigrations(): Promise<{ applied: string[]; skipped: string[] }> {
  const migrationsDir = path.resolve(__dirname, 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await migrationPool.connect();
  let lockAcquired = false;
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    // Acquire dedicated advisory lock before any migration inspection or execution
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;

    // Ensure migrations table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const { rows: appliedRows } = await client.query<{ name: string }>(
      'SELECT name FROM schema_migrations ORDER BY id ASC'
    );
    const appliedSet = new Set(appliedRows.map((r) => r.name));

    for (const file of files) {
      if (appliedSet.has(file)) {
        skipped.push(file);
        continue;
      }

      console.log(`Applying migration: ${file}...`);
      const filePath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(filePath, 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        console.log(`Successfully applied: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`Error applying migration ${file}:`, err);
        throw err;
      }
    }

    return { applied, skipped };
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
      } catch (unlockErr) {
        console.error('Error releasing migration advisory lock:', unlockErr);
      }
    }
    client.release();
  }
}

// CLI runner
if (require.main === module) {
  runMigrations()
    .then(({ applied, skipped }) => {
      console.log(`Migration complete. Applied: ${applied.length}, Skipped: ${skipped.length}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
