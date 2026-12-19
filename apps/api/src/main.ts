import { NotificationsService } from './notifications/notifications.service';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { loadApiConfig } from '@motionexai/config';
import { RealtimeGateway } from './messaging/realtime.gateway';
import { SessionService } from './auth/session.service';
import { MembershipService } from './auth/membership.service';
import { PrismaService } from './database/prisma.service';
import { MessagingService } from './messaging/messaging.service';
import { validateTrustedProxyConfiguration } from './conditional-access/request-network';
import { SpreadsheetsService } from './spreadsheets/spreadsheets.service';

/** API bootstrap. Keep private API responses out of browser/proxy caches. */
async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  validateTrustedProxyConfiguration();
  const app = await NestFactory.create(AppModule, { cors: true });

  // Disable Express-generated ETags for this private REST API. A cached 304
  // must not stand in for a fresh identity or tenant verification response.
  app.getHttpAdapter().getInstance().disable('etag');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());
  app.setGlobalPrefix('v1');
  app.enableShutdownHooks();
  await app.listen(config.api.port);
  const realtime = new RealtimeGateway(app.getHttpServer(), app.get(SessionService), app.get(MembershipService), app.get(PrismaService), app.get(MessagingService), app.get(NotificationsService), app.get(SpreadsheetsService));
  app.getHttpServer().on('close', () => void realtime.close());
  const logger = new Logger('Bootstrap');
  logger.log(`MotionexAI Messenger API listening on port ${config.api.port}`);
}

void bootstrap();
