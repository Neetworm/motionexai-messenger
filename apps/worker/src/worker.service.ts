import type { WorkerConfig } from '@motionexai/config';
import { WorkerLogger } from './logger.service';

/**
 * Worker service.
 *
 * Foundation for the standalone background worker. It runs a periodic
 * heartbeat loop. Job-queue infrastructure (Redis/BullMQ) is NOT introduced
 * yet — it is added in a later milestone. Every job will later re-establish
 * tenant context and re-check authorization at execution time.
 */
export class WorkerService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly config: WorkerConfig,
    private readonly logger: WorkerLogger,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.logger.log('Worker starting', { intervalMs: this.config.intervalMs });
    this.timer = setInterval(() => this.runOnce(), this.config.intervalMs);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.logger.log('Worker stopped');
  }

  /** A single iteration. Currently a heartbeat; real jobs are added later. */
  private runOnce(): void {
    this.logger.log('Worker heartbeat');
  }
}
