import { describe, expect, it } from 'vitest';
import { ApiClient } from '../index';

describe('api-client', () => {
  it('prefixes requests with the /v1 API path', async () => {
    let calledUrl = '';
    const client = new ApiClient({
      baseUrl: 'http://api.example.com',
      getToken: () => 'token-1',
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrl = String(input);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req-1' },
      });
    }) as typeof fetch;

    try {
      const result = await client.request<{ ok: boolean }>('/health');
      expect(calledUrl).toBe('http://api.example.com/v1/health');
      expect(result.data.ok).toBe(true);
      expect(result.requestId).toBe('req-1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('throws a typed ApiClientError on a non-ok response', async () => {
    const client = new ApiClient({
      baseUrl: 'http://api.example.com',
      getToken: () => null,
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'No' } }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req-2' },
      })) as typeof fetch;

    try {
      await expect(client.request('/health')).rejects.toMatchObject({
        status: 401,
        requestId: 'req-2',
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
