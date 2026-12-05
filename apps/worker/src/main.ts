import { WorkerService } from './worker.service';
import { WorkerLogger } from './logger.service';
import { loadWorkerConfig } from '@motionexai/config';

/**
 * Worker bootstrap.
 *
 * An independently executable background worker. It loads and validates its
 * configuration, then runs the periodic loop. Graceful shutdown on process
 * signals. No job-queue infrastructure is wired yet.
 */
async function bootstrap(): Promise<void> {
  const config = loadWorkerConfig();
  const logger = new WorkerLogger();
  const worker = new WorkerService(config, logger);

  worker.start();

  const shutdown = async (signal: string): Promise<void> => {
    logger.log(`Received ${signal}, shutting down`);
    await worker.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
