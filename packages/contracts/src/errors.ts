/**
 * Client-side typed errors for the API client packages.
 *
 * These map the server's `ApiErrorBody` (see `./http`) into a typed error so
 * consumers can branch on `code` without parsing messages.
 */
import type { ErrorCodeValue } from './http';

/** Base class for all typed API errors. */
export class ApiClientError extends Error {
  readonly code: ErrorCodeValue;
  readonly status: number;
  readonly requestId: string;
  readonly details?: ReadonlyArray<{ readonly field: string; readonly message: string }>;

  constructor(params: {
    code: ErrorCodeValue;
    message: string;
    status: number;
    requestId: string;
    details?: ReadonlyArray<{ readonly field: string; readonly message: string }>;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}

/** Error thrown when authentication is missing or invalid. */
export class UnauthenticatedError extends ApiClientError {
  constructor(message: string, requestId: string) {
    super({ code: 'UNAUTHENTICATED', message, status: 401, requestId });
    this.name = 'UnauthenticatedError';
  }
}

/** Error thrown when the caller is not permitted to perform the action. */
export class ForbiddenError extends ApiClientError {
  constructor(message: string, requestId: string) {
    super({ code: 'FORBIDDEN', message, status: 403, requestId });
    this.name = 'ForbiddenError';
  }
}
