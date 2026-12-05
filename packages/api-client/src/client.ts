/**
 * Typed REST client for the MotionexAI Messenger `/v1` API.
 *
 * A thin, dependency-free wrapper over `fetch` that attaches authentication,
 * normalizes errors into typed `ApiClientError`s, and records request ids.
 * Tenant context is never sent from here as a trusted value — the API derives
 * it from the authenticated session.
 */
import {
  ApiClientError,
  type ApiErrorBody,
} from '@motionexai/contracts';

export interface ApiClientConfig {
  /** API base URL, e.g. `http://localhost:3001`. */
  readonly baseUrl: string;
  /** Provides the current bearer token, or null when unauthenticated. */
  readonly getToken: () => string | null | Promise<string | null>;
  /** Optional request timeout in milliseconds. */
  readonly timeoutMs?: number;
}

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface ApiResponse<T> {
  readonly status: number;
  readonly requestId: string;
  readonly data: T;
}

export class ApiClient {
  constructor(private readonly config: ApiClientConfig) {}

  async request<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const url = `${this.config.baseUrl.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
    const token = await this.config.getToken();

    const controller = new AbortController();
    const timeout = this.config.timeoutMs ?? 15_000;
    const timer = setTimeout(() => controller.abort(), timeout);
    if (options.signal) {
      options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (error) {
      throw new ApiClientError({
        code: 'INTERNAL_ERROR',
        message: `Network request failed: ${(error as Error).message}`,
        status: 0,
        requestId: 'unknown',
      });
    } finally {
      clearTimeout(timer);
    }

    const requestId =
      response.headers.get('x-request-id') ??
      (await this.safeJson<{ requestId?: string }>(response))?.requestId ??
      'unknown';

    if (!response.ok) {
      const body = await this.safeJson<ApiErrorBody>(response);
      throw new ApiClientError({
        code: body?.error?.code ?? 'INTERNAL_ERROR',
        message: body?.error?.message ?? `Request failed with status ${response.status}`,
        status: response.status,
        requestId,
        details: body?.error?.details,
      });
    }

    if (response.status === 204) {
      return { status: response.status, requestId, data: undefined as T };
    }
    const data = (await response.json()) as T;
    return { status: response.status, requestId, data };
  }

  private async safeJson<T>(response: Response): Promise<T | null> {
    try {
      return (await response.json()) as T;
    } catch {
      return null;
    }
  }
}
