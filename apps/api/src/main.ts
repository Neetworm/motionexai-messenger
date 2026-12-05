import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { loadApiConfig } from '@motionexai/config';

/**
 * API bootstrap.
 *
 * Loads and validates configuration before starting the HTTP server. The
 * global exception filter provides centralized error handling so every route
 * returns a consistent error shape.
 */
async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  const app = await NestFactory.create(AppModule, { cors: true });

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  // All REST routes are served under the versioned /v1 contract.
  app.setGlobalPrefix('v1');

  app.enableShutdownHooks();

  await app.listen(config.api.port);
  const logger = new Logger('Bootstrap');
  logger.log(`MotionexAI Messenger API listening on port ${config.api.port}`);
}

void bootstrap();
