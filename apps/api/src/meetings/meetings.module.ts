import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { LiveKitService } from './livekit.service';
@Module({imports:[AuthModule,DatabaseModule],controllers:[MeetingsController],providers:[MeetingsService,LiveKitService]})
export class MeetingsModule {}
