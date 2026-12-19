import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SpreadsheetsController } from './spreadsheets.controller';
import { SpreadsheetsService } from './spreadsheets.service';

@Module({ imports: [AuthModule], controllers: [SpreadsheetsController], providers: [SpreadsheetsService], exports: [SpreadsheetsService] })
export class SpreadsheetsModule {}
