import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { LoggerModule } from './common/logger/logger.module';
import { AuthModule } from './auth/auth.module';
import { FilesModule } from './files/files.module';
import { SearchModule } from './search/search.module';
import { MeetingsModule } from './meetings/meetings.module';
import { AccessModule } from './conditional-access/access.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { TasksModule } from './tasks/tasks.module';
import { SpreadsheetsModule } from './spreadsheets/spreadsheets.module';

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
    AccessModule,
    NotificationsModule,
    AnnouncementsModule,
    TasksModule,
    SpreadsheetsModule,
  ],
})
export class AppModule {}
