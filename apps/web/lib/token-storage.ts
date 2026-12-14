/**
 * Web token storage — sessionStorage-backed implementation of the auth-client
 * `TokenStorage` boundary.
 *
 * Stores the OIDC TokenSet (access/refresh/id tokens) under a single namespaced
 * key. Tokens are never written to URLs, logs, or the UI. On load, a malformed
 * record is treated as absent. Expiration is handled by the auth provider.
 */
import type { TokenStorage, TokenSet } from '@motionexai/auth-client';

const STORAGE_KEY = 'motionexai.oidc.tokens';

export class WebTokenStorage implements TokenStorage {
  async save(tokens: TokenSet): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    } catch {
      throw new Error('Browser session storage is unavailable. Enable it and sign in again.');
    }
  }

  async load(): Promise<TokenSet | null> {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<TokenSet>;
      if (
        typeof parsed.accessToken !== 'string' ||
        typeof parsed.expiresAt !== 'number'
      ) {
        return null;
      }
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        idToken: parsed.idToken,
        expiresAt: parsed.expiresAt,
        tokenType: parsed.tokenType ?? 'Bearer',
      };
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Storage for the MotionexAI API session token (issued by `/v1/auth/session`).
 * Kept separate from the OIDC token set so the two lifecycles are independent.
 *
 * The tenantId is stored alongside the token so a refreshed session can restore
 * the previously selected tenant. It is NOT trusted as authorization — the
 * backend re-verifies the membership on every tenant switch and `/v1/me` call.
 */
const SESSION_KEY = 'motionexai.api.session';

export interface StoredApiSession {
  readonly token: string;
  readonly expiresAt: number;
  readonly tenantId: string | null;
}

export class WebSessionStorage {
  async save(session: StoredApiSession): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      throw new Error('Browser session storage is unavailable. Enable it and sign in again.');
    }
  }

  async load(): Promise<StoredApiSession | null> {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredApiSession>;
      if (typeof parsed.token !== 'string' || typeof parsed.expiresAt !== 'number') {
        return null;
      }
      return {
        token: parsed.token,
        expiresAt: parsed.expiresAt,
        tenantId: typeof parsed.tenantId === 'string' ? parsed.tenantId : null,
      };
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }
}
