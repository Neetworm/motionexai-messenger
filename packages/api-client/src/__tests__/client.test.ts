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

  it('does not duplicate the API prefix for shared contract paths', async () => {
    const originalFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      for (const baseUrl of ['http://api.example.com', 'http://api.example.com/v1']) {
        const client = new ApiClient({ baseUrl, getToken: () => null });
        await client.request('/v1/auth/session');
      }
      expect(urls).toEqual(['http://api.example.com/v1/auth/session', 'http://api.example.com/v1/auth/session']);
    } finally { globalThis.fetch = originalFetch; }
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

  describe('response parsing without x-request-id header', () => {
    it('parses a successful JSON response when the header is absent', async () => {
      const client = new ApiClient({
        baseUrl: 'http://api.example.com',
        getToken: () => 'token-1',
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
          // No x-request-id header
        })) as typeof fetch;

      try {
        const result = await client.request<{ ok: boolean }>('/health');
        expect(result.data.ok).toBe(true);
        // Falls back to the body's requestId field, then to 'unknown'.
        expect(result.requestId).toBe('unknown');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('parses a successful JSON array response when the header is absent', async () => {
      const client = new ApiClient({
        baseUrl: 'http://api.example.com',
        getToken: () => 'token-1',
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify([{ id: '1' }, { id: '2' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      try {
        const result = await client.request<readonly { id: string }[]>('/items');
        expect(Array.isArray(result.data)).toBe(true);
        expect(result.data).toHaveLength(2);
        expect(result.requestId).toBe('unknown');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('throws a typed ApiClientError on a non-ok response when the header is absent', async () => {
      const client = new ApiClient({
        baseUrl: 'http://api.example.com',
        getToken: () => 'token-1',
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ error: { code: 'FORBIDDEN', message: 'No access' } }),
          {
            status: 403,
            headers: { 'content-type': 'application/json' },
          },
        )) as typeof fetch;

      try {
        await expect(client.request('/health')).rejects.toMatchObject({
          status: 403,
          code: 'FORBIDDEN',
          message: 'No access',
        });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('handles 204 No Content correctly without a request-id header', async () => {
      const client = new ApiClient({
        baseUrl: 'http://api.example.com',
        getToken: () => 'token-1',
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(null, {
          status: 204,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      try {
        const result = await client.request<void>('/delete');
        expect(result.status).toBe(204);
        expect(result.data).toBeUndefined();
        expect(result.requestId).toBe('unknown');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('extracts requestId from the body when both header and body field are checked once', async () => {
      const client = new ApiClient({
        baseUrl: 'http://api.example.com',
        getToken: () => 'token-1',
      });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ requestId: 'body-req-99', ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      try {
        const result = await client.request<{ ok: boolean }>('/health');
        expect(result.data.ok).toBe(true);
        // The body's requestId is used when the header is absent.
        expect(result.requestId).toBe('body-req-99');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});
