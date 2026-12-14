
/**
 * OIDC authorization-code-with-PKCE client boundary.
 *
 * Builds authorization URLs, performs code-for-token exchange, and manages
 * token lifecycle. This is the client side of authentication; the actual
 * identity verification happens in Keycloak and the API. No tenant context is
 * derived here — tenant selection is a separate, server-verified step.
 */

import type { TokenStorage, TokenSet } from './storage';

export interface OidcConfig {
  /** Keycloak issuer base URL, e.g. https://id.example.com/realms/master. */
  readonly issuer: string;

  /** OAuth client id. */
  readonly clientId: string;

  /** Redirect URI registered for this client. */
  readonly redirectUri: string;

  /** Optional scopes (space-delimited). */
  readonly scope?: string;
  /** Optional initial-token verifier, executed before persistence (desktop OIDC nonce/JWKS). */
  readonly validateInitialTokens?: (tokens: TokenSet) => Promise<void>;
}

export interface OidcClient {
  buildAuthorizationUrl(state: string, codeChallenge: string): string;
  exchangeCode(code: string, codeVerifier: string): Promise<TokenSet>;
  refreshTokens(refreshToken: string): Promise<TokenSet>;
  buildEndSessionUrl(postLogoutRedirectUri?: string): string;
  getTokens(): Promise<TokenSet | null>;
  clearTokens(): Promise<void>;
}

/** Cryptographically random, URL-safe string for PKCE and state. */
export function randomUrlSafeString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);

  let binary = '';

  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Compute a PKCE S256 code challenge from a verifier. */
export async function computeCodeChallenge(
  verifier: string,
): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);

  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createOidcClient(
  config: OidcConfig,
  storage: TokenStorage,
): OidcClient {
  const issuer = config.issuer.replace(/\/+$/, '');

  // Standard Keycloak OpenID Connect endpoints.
  const authorizationEndpoint = `${issuer}/protocol/openid-connect/auth`;
  const tokenEndpoint = `${issuer}/protocol/openid-connect/token`;
  const logoutEndpoint = `${issuer}/protocol/openid-connect/logout`;

  return {
    buildAuthorizationUrl(
      state: string,
      codeChallenge: string,
    ): string {
      const url = new URL(authorizationEndpoint);

      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', config.redirectUri);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      url.searchParams.set('state', state);
      url.searchParams.set(
        'scope',
        config.scope ?? 'openid profile email',
      );

      return url.toString();
    },

    async exchangeCode(
      code: string,
      codeVerifier: string,
    ): Promise<TokenSet> {
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: config.clientId,
          code,
          redirect_uri: config.redirectUri,
          code_verifier: codeVerifier,
        }),
      });

      if (!response.ok) {
        throw new Error(
          `Token exchange failed: ${response.status} ${response.statusText}`,
        );
      }

      const body = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
        id_token?: string;
        expires_in: number;
        token_type: string;
      };

      const tokens: TokenSet = {
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        idToken: body.id_token,
        expiresAt: Date.now() + body.expires_in * 1000,
        tokenType: body.token_type ?? 'Bearer',
      };

      await config.validateInitialTokens?.(tokens);
      await storage.save(tokens);

      return tokens;
    },

    async refreshTokens(refreshToken: string): Promise<TokenSet> {
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: config.clientId,
          refresh_token: refreshToken,
        }),
      });

      if (!response.ok) {
        throw new Error(
          `Token refresh failed: ${response.status} ${response.statusText}`,
        );
      }

      const body = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
        id_token?: string;
        expires_in: number;
        token_type: string;
      };

      const tokens: TokenSet = {
        accessToken: body.access_token,
        refreshToken: body.refresh_token ?? refreshToken,
        idToken: body.id_token,
        expiresAt: Date.now() + body.expires_in * 1000,
        tokenType: body.token_type ?? 'Bearer',
      };

      await storage.save(tokens);

      return tokens;
    },

    buildEndSessionUrl(
      postLogoutRedirectUri?: string,
    ): string {
      const url = new URL(logoutEndpoint);

      url.searchParams.set('client_id', config.clientId);

      if (postLogoutRedirectUri) {
        url.searchParams.set(
          'post_logout_redirect_uri',
          postLogoutRedirectUri,
        );
      }

      return url.toString();
    },

    async getTokens(): Promise<TokenSet | null> {
      return storage.load();
    },

    async clearTokens(): Promise<void> {
      await storage.clear();
    },
  };
}
