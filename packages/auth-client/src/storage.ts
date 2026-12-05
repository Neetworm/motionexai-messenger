/**
 * Token storage boundary.
 *
 * A minimal, secure-by-default abstraction over token storage. The web and
 * desktop apps provide an implementation backed by a memory or secure store;
 * nothing sensitive is ever persisted to plaintext local files by this package.
 */

export interface TokenStorage {
  save(tokens: TokenSet): Promise<void>;
  load(): Promise<TokenSet | null>;
  clear(): Promise<void>;
}

export interface TokenSet {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly idToken?: string;
  /** Expiry epoch milliseconds. */
  readonly expiresAt: number;
  /** Token type, e.g. `Bearer`. */
  readonly tokenType: string;
}

/** In-memory token storage. Safe default; not shared across reloads. */
export class InMemoryTokenStorage implements TokenStorage {
  private tokens: TokenSet | null = null;

  async save(tokens: TokenSet): Promise<void> {
    this.tokens = tokens;
  }

  async load(): Promise<TokenSet | null> {
    return this.tokens;
  }

  async clear(): Promise<void> {
    this.tokens = null;
  }
}
