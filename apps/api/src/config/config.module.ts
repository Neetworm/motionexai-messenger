import { Global, Module } from '@nestjs/common';
import { ConfigService } from './config.service';

/**
 * Configuration module.
 *
 * Global so any feature module can inject `ConfigService` without importing
 * this module again. Configuration is validated once at startup via
 * @motionexai/config and exposed as a typed, read-only service.
 */
@Global()
@Module({
  providers: [ConfigService],
  exports: [ConfigService],
})
export class ConfigModule {}
