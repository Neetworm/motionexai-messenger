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
  API_BASE_PATH,
  type ApiErrorBody,
} from '@motionexai/contracts';
import type { ConversationView, MessageView, MessageSyncResponse, ReceiptRequest, ReceiptView, UnreadCount } from '@motionexai/contracts';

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

  listConversations() { return this.request<ConversationView[]>('/messaging/conversations'); }
  getConversation(id:string) { return this.request<ConversationView>(`/messaging/conversations/${encodeURIComponent(id)}`); }
  sendMessage(id:string, body:{clientMessageId:string;content:string;attachmentId?:string}) { return this.request<MessageView>(`/messaging/conversations/${encodeURIComponent(id)}/messages`,{method:'POST',body}); }
  getMessages(id:string,before?:string,limit=50) { const q=new URLSearchParams({limit:String(limit),...(before?{before}:{})});return this.request<MessageView[]>(`/messaging/conversations/${encodeURIComponent(id)}/messages?${q}`); }
  syncMessages(id:string,after='0') { return this.request<MessageSyncResponse>(`/messaging/conversations/${encodeURIComponent(id)}/sync?after=${encodeURIComponent(after)}`); }
  updateReceipt(id:string,body:ReceiptRequest) { return this.request<ReceiptView>(`/messaging/conversations/${encodeURIComponent(id)}/receipts`,{method:'POST',body}); }
  getUnreadCounts() { return this.request<UnreadCount[]>('/messaging/unread-counts'); }

  async request<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const versionedPath = normalizedPath === API_BASE_PATH || normalizedPath.startsWith(`${API_BASE_PATH}/`)
      ? normalizedPath : `${API_BASE_PATH}${normalizedPath}`;
    const url = `${base.endsWith(API_BASE_PATH) ? base.slice(0, -API_BASE_PATH.length) : base}${versionedPath}`;
    const token = await this.config.getToken();

    const controller = new AbortController();
    const timeout = this.config.timeoutMs ?? 15_000;
    const timer = setTimeout(() => controller.abort(), timeout);
    if (options.signal) {
      options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    let response: Response;
    let bodyText: string;
    try {
      response = await fetch(url, {
        method: options.method ?? 'GET',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers,
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      bodyText = await response.text();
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

    // Extract the request ID from the response header, falling back to the
    // parsed body's `requestId` field, then to a safe default.
    let requestId = response.headers.get('x-request-id');
    if (!requestId) {
      requestId = this.extractRequestId(bodyText);
    }

    if (!response.ok) {
      const body = this.parseJson<ApiErrorBody>(bodyText);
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

    // For a successful non-204 response the body is expected to be valid JSON.
    const data = this.parseJson<T>(bodyText);
    if (data === undefined) {
      throw new ApiClientError({ code: 'INTERNAL_ERROR', message: 'Invalid JSON response', status: response.status, requestId });
    }
    return { status: response.status, requestId, data };
  }

  /** Safely extract a `requestId` string from a raw JSON body text. */
  private extractRequestId(bodyText: string): string {
    const parsed = this.parseJson<{ requestId?: string }>(bodyText);
    return typeof parsed?.requestId === 'string' ? parsed.requestId : 'unknown';
  }

  /** Parse a JSON body text, returning undefined for empty or malformed input. */
  private parseJson<T>(bodyText: string): T | undefined {
    if (!bodyText) return undefined;
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      return undefined;
    }
  }
}
