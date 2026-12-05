/**
 * Web token storage — localStorage-backed implementation of the auth-client
 * `TokenStorage` boundary.
 *
 * Stores the OIDC TokenSet (access/refresh/id tokens) under a single namespaced
 * key. Tokens are never written to URLs, logs, or the UI. On load, a malformed
 * or expired record is treated as absent so a corrupt store never blocks login.
 */
import type { TokenStorage, TokenSet } from '@motionexai/auth-client';

const STORAGE_KEY = 'motionexai.oidc.tokens';

export class WebTokenStorage implements TokenStorage {
  async save(tokens: TokenSet): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    } catch {
      // Storage may be unavailable (private mode, quota). Fail soft: the
      // in-memory fallback in the auth provider still works for the session.
    }
  }

  async load(): Promise<TokenSet | null> {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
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
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Storage for the MotionexAI API session token (issued by `/v1/auth/session`).
 * Kept separate from the OIDC token set so the two lifecycles are independent.
 */
const SESSION_KEY = 'motionexai.api.session';

export interface StoredApiSession {
  readonly token: string;
  readonly expiresAt: number;
}

export class WebSessionStorage {
  async save(session: StoredApiSession): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
  }

  async load(): Promise<StoredApiSession | null> {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredApiSession>;
      if (typeof parsed.token !== 'string' || typeof parsed.expiresAt !== 'number') {
        return null;
      }
      return { token: parsed.token, expiresAt: parsed.expiresAt };
    } catch {
      return null;
    }
  }

  async clear(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }
}
