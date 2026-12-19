import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ErrorCode, type ApiErrorBody, type ErrorCodeValue } from '@motionexai/contracts';
import { AccessPolicyDeniedError } from '../../conditional-access/access-error';

/** Map an HTTP status to a stable machine-readable error code. */
function statusToErrorCode(status: number): ErrorCodeValue {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHENTICATED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    default:
      return 'INTERNAL_ERROR';
  }
}

/**
 * Centralized exception filter.
 *
 * Every thrown error — HTTP exception or unexpected exception — is converted
 * into the standard `ApiErrorBody` shape. Internal error details are logged,
 * never returned to the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId =
      (request.headers['x-request-id'] as string | undefined) ?? crypto.randomUUID();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let details: ApiErrorBody['error']['details'];
    let explicitCode: ErrorCodeValue | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const obj = body as Record<string, unknown>;
        message = typeof obj.message === 'string' ? obj.message : exception.message;
        if (typeof obj.code === 'string' && Object.values(ErrorCode).includes(obj.code as ErrorCodeValue)) explicitCode = obj.code as ErrorCodeValue;
        if (Array.isArray(obj.details)) details = obj.details.filter((item): item is { field: string; message: string } => !!item && typeof item === 'object' && typeof (item as Record<string, unknown>).field === 'string' && typeof (item as Record<string, unknown>).message === 'string');
        if (Array.isArray(obj.message)) {
          details = obj.message.map((m) => ({ field: '', message: String(m) }));
        }
      }
    } else if (exception instanceof Error) {
      this.logger.error(`Unhandled error: ${exception.message}`, exception.stack);
    }

    const payload: ApiErrorBody = {
      error: {
        code: exception instanceof AccessPolicyDeniedError ? "ACCESS_POLICY_DENIED" : explicitCode ?? statusToErrorCode(status),
        message,
        details,
      },
      requestId,
    };

    response.status(status).json(payload);
  }
}
