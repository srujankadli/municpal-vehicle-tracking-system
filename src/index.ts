import { app } from './app';
import { config, validateProductionConfig } from './config';
import { runtimePool } from './db/pool';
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

const server = app.listen(config.port, () => {
  logger.info(
    { event: 'SERVER_STARTED', port: config.port, environment: config.env },
    `Smart Municipal Waste Management Backend running on port ${config.port} (${config.env})`
  );
});

// Graceful shutdown
const shutdown = async () => {
  logger.info({ event: 'SERVER_SHUTTING_DOWN' }, 'Shutting down gracefully...');
  server.close(async () => {
    try {
      await runtimePool.end();
      logger.info({ event: 'DATABASE_POOL_CLOSED' }, 'Database pool closed.');
      process.exit(0);
    } catch (err) {
      logger.error({ event: 'SHUTDOWN_ERROR', err }, 'Error during pool shutdown');
      process.exit(1);
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
