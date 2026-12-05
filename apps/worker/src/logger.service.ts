/**
 * Worker logger.
 *
 * A lightweight structured logger for the standalone worker. The worker is an
 * independently executable process and does not depend on the NestJS framework;
 * full structured (JSON) transport and job correlation are introduced as
 * job-queue infrastructure arrives in later milestones.
 */
export class WorkerLogger {
  private readonly tag = 'Worker';

  log(message: string, context?: Record<string, unknown>): void {
    console.log(this.format(message, context));
  }

  warn(message: string, context?: Record<string, unknown>): void {
    console.warn(this.format(message, context));
  }

  error(message: string, context?: Record<string, unknown>, trace?: string): void {
    const formatted = this.format(message, context);
    if (trace) {
      console.error(`${formatted}\n${trace}`);
    } else {
      console.error(formatted);
    }
  }

  private format(message: string, context?: Record<string, unknown>): string {
    if (!context) return `[${this.tag}] ${message}`;
    const keys = Object.keys(context);
    if (keys.length === 0) return `[${this.tag}] ${message}`;
    const pairs = keys.map((k) => `${k}=${String(context[k])}`);
    return `[${this.tag}] ${message} [${pairs.join(', ')}]`;
  }
}
