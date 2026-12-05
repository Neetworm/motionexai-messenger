import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';

/**
 * Request logging interceptor.
 *
 * Logs the method, route, status and duration for each request, correlated by
 * request id. It never logs request bodies or tokens.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { id?: string }>();
    const requestId =
      (request.headers['x-request-id'] as string | undefined) ?? crypto.randomUUID();
    const start = Date.now();

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - start;
        this.logger.log(
          `${request.method} ${request.originalUrl} -> ${request.statusCode ?? 200} (${duration}ms)`,
          { requestId },
        );
      }),
    );
  }
}
