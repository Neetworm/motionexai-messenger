
import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { LoggerModule } from './common/logger/logger.module';
import { AuthModule } from './auth/auth.module';
import { FilesModule } from './files/files.module';
import { SearchModule } from './search/search.module';
import { MeetingsModule } from './meetings/meetings.module';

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
    FilesModule,
    SearchModule,
    MeetingsModule,
  ],
})
export class AppModule {}
