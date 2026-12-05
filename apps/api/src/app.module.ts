
import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { LoggerModule } from './common/logger/logger.module';
import { AuthModule } from './auth/auth.module';

/**
 * Root application module.
 *
 * Foundation modules provide shared infrastructure.
 * AuthModule owns OIDC authentication, identity resolution,
 * session management and membership-based tenant authorization.
 */
@Module({
  imports: [
    LoggerModule,
    ConfigModule,
    DatabaseModule,
    HealthModule,
    AuthModule,
  ],
})
export class AppModule {}
