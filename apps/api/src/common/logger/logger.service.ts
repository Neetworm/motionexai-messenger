import { Injectable, Logger, Scope } from '@nestjs/common';

/**
 * Structured logging service.
 *
 * Wraps Nest's Logger and supports attaching request context (request id,
 * tenant claim, route) so log lines can be correlated. This is the foundation
 * for structured logging; the concrete transport stays pluggable.
 */
@Injectable({ scope: Scope.DEFAULT })
export class LoggerService {
  private readonly logger = new Logger('MotionexAI');

  /** Log with structured context fields. */
  log(message: string, context?: Record<string, unknown>): void {
    this.logger.log(this.format(message, context));
  }

  warn(message: string, context?: Record<string, unknown>): void {
    this.logger.warn(this.format(message, context));
  }

  error(message: string, context?: Record<string, unknown>, trace?: string): void {
    const formatted = this.format(message, context);
    if (trace) {
      this.logger.error(`${formatted}\n${trace}`);
    } else {
      this.logger.error(formatted);
    }
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this.logger.debug(this.format(message, context));
  }

  private format(message: string, context?: Record<string, unknown>): string {
    if (!context) return message;
    const keys = Object.keys(context);
    if (keys.length === 0) return message;
    const pairs = keys.map((k) => `${k}=${String(context[k])}`);
    return `${message} [${pairs.join(', ')}]`;
  }
}
