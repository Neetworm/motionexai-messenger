/**
 * Shared HTTP contract types: status codes, error codes, and a standard
 * error response shape. These keep client and server error handling aligned.
 */
import { API_BASE_PATH } from './version';

/** Standard HTTP status codes used across the API. */
export const HttpStatus = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  UNPROCESSABLE: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL: 500,
  NOT_IMPLEMENTED: 501,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type HttpStatusValue = (typeof HttpStatus)[keyof typeof HttpStatus];

/** Machine-readable error codes. Kept in one place to avoid drift. */
export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  ACCESS_POLICY_DENIED: 'ACCESS_POLICY_DENIED',
  TENANT_REQUIRED: 'TENANT_REQUIRED',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  CELL_VERSION_CONFLICT: 'CELL_VERSION_CONFLICT',
  OPERATION_ID_REUSED: 'OPERATION_ID_REUSED',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Standard error response body returned by the API. */
export interface ApiErrorBody {
  readonly error: {
    readonly code: ErrorCodeValue;
    readonly message: string;
    /** Optional field-level validation details. */
    readonly details?: ReadonlyArray<{ readonly field: string; readonly message: string }>;
  };
  /** Correlation id for log correlation (never contains tenant secrets). */
  readonly requestId: string;
}

/** Convenience: the base API path, re-exported for clients. */
export const API_PATH_BASE = API_BASE_PATH;
