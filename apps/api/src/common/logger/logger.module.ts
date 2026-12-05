import { Global, Module } from '@nestjs/common';
import { LoggerService } from './logger.service';

/**
 * Structured logging module.
 *
 * Global so every module injects the same logger. The service wraps Nest's
 * Logger with request-scoped context; a fuller structured (JSON) transport is
 * introduced when the logging foundation is integrated.
 */
@Global()
@Module({
  providers: [LoggerService],
  exports: [LoggerService],
})
export class LoggerModule {}
