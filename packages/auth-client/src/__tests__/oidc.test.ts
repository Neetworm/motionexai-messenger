import { describe, expect, it } from 'vitest';
import {
  InMemoryTokenStorage,
  createOidcClient,
  computeCodeChallenge,
  randomUrlSafeString,
} from '../index';

describe('auth-client/oidc', () => {
  it('builds a PKCE authorization URL with required parameters', () => {
    const client = createOidcClient(
      {
        issuer: 'https://id.example.com/realms/master',
        clientId: 'web',
        redirectUri: 'http://localhost:3000/auth/callback',
      },
      new InMemoryTokenStorage(),
    );
    const url = client.buildAuthorizationUrl('state-1', 'challenge-1');
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/realms/master/protocol/openid-connect/auth');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(parsed.searchParams.get('state')).toBe('state-1');
  });

  it('computes a stable S256 code challenge', async () => {
    const a = await computeCodeChallenge('verifier-value');
    const b = await computeCodeChallenge('verifier-value');
    expect(a).toBe(b);
    expect(a).not.toContain('=');
  });

  it('generates url-safe random strings', () => {
    const value = randomUrlSafeString();
    expect(value).toMatch(/^[a-zA-Z0-9-_]+$/);
  });
});

describe('auth-client/storage', () => {
  it('round-trips a token set through memory storage', async () => {
    const storage = new InMemoryTokenStorage();
    await storage.save({
      accessToken: 'a',
      expiresAt: Date.now() + 1000,
      tokenType: 'Bearer',
    });
    const loaded = await storage.load();
    expect(loaded?.accessToken).toBe('a');
    await storage.clear();
    expect(await storage.load()).toBeNull();
  });
});
