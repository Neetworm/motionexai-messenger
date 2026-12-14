import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { ObjectStorage } from './object-storage';
import { UploadConcurrencyInterceptor } from './upload-concurrency.interceptor';
@Module({imports:[AuthModule],controllers:[FilesController],providers:[FilesService,ObjectStorage,UploadConcurrencyInterceptor]})
export class FilesModule{}
