import { app } from './app';
import { config, validateProductionConfig } from './config';
import { runMigrations } from './db/migrate';
import { seedDemoData } from './db/seed';
import { runtimePool } from './db/pool';
import { MunicipalReferenceService } from './services/municipal-reference.service';
import { logger } from './utils/logger';

// Enforce production security readiness
const prodCheck = validateProductionConfig();
if (!prodCheck.valid) {
  logger.error(
    { event: 'CONFIG_VALIDATION_FAILED', errors: prodCheck.errors },
    '[CONFIG_FATAL] Insecure configuration detected for current environment:'
  );
  if (config.env === 'production') {
    process.exit(1);
  }
}

async function initializeDatabase(): Promise<void> {
  try {
    const rawDbUrl = (process.env.DATABASE_URL || config.database.url || '').trim();
    let targetHost = config.database.host;
    if (rawDbUrl) {
      try {
        targetHost = new URL(rawDbUrl).hostname;
      } catch {
        targetHost = 'invalid-url';
      }
    }
    logger.info(
      {
        event: 'DB_CONFIG_CHECK',
        databaseUrlDetected: Boolean(rawDbUrl),
        targetHost,
        environment: config.env,
      },
      `Database startup check: DATABASE_URL detected=${Boolean(rawDbUrl)}, host=${targetHost}`
    );

    const migResult = await runMigrations();
    logger.info(
      { event: 'DB_MIGRATIONS_COMPLETE', applied: migResult.applied.length, skipped: migResult.skipped.length },
      `Database migrations ready (applied: ${migResult.applied.length}, skipped: ${migResult.skipped.length})`
    );
    await seedDemoData();
    logger.info({ event: 'DB_SEED_COMPLETE' }, 'Municipal seed data verified.');

    // Auto-populate Bengaluru Central 63 statutory wards if reference table is empty
    try {
      const { rows } = await runtimePool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ref_ward_boundaries');
      if (parseInt(rows[0]?.count || '0', 10) === 0) {
        await MunicipalReferenceService.importBengaluruCentral({ dryRun: false });
        logger.info({ event: 'BENGALURU_WARDS_IMPORTED' }, 'Bengaluru Central 63 statutory wards imported.');
      }
    } catch (refErr: any) {
      logger.warn(
        { event: 'BENGALURU_WARDS_IMPORT_SKIPPED', message: refErr?.message },
        'Could not auto-import Bengaluru Central wards on startup (non-fatal).'
      );
    }
  } catch (err: any) {
    logger.error({ event: 'DB_INIT_FAILED', message: err?.message, err }, 'Failed to initialize database on startup');
    throw err;
  }
}

let server: ReturnType<typeof app.listen> | null = null;

initializeDatabase()
  .then(() => {
    server = app.listen(config.port, () => {
      logger.info(
        { event: 'SERVER_STARTED', port: config.port, environment: config.env },
        `Smart Municipal Waste Management Backend running on port ${config.port} (${config.env})`
      );
    });
  })
  .catch(() => {
    process.exit(1);
  });

// Graceful shutdown
const shutdown = async () => {
  logger.info({ event: 'SERVER_SHUTTING_DOWN' }, 'Shutting down gracefully...');
  const closePools = async () => {
    try {
      await runtimePool.end();
      logger.info({ event: 'DATABASE_POOL_CLOSED' }, 'Database pool closed.');
      process.exit(0);
    } catch (err) {
      logger.error({ event: 'SHUTDOWN_ERROR', err }, 'Error during pool shutdown');
      process.exit(1);
    }
  };
  if (server) {
    server.close(closePools);
  } else {
    await closePools();
  }
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
