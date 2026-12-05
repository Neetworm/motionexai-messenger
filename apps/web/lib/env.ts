/**
 * Frontend environment configuration.
 *
 * Reads the `NEXT_PUBLIC_*` values the web app needs to talk to Keycloak (OIDC)
 * and the MotionexAI API. These are build-time public values — they contain no
 * secrets (the OIDC client is a public client using PKCE; the client secret,
 * if any, lives only in the backend).
 *
 * Values are validated lazily (on first access) rather than at module load, so
 * static prerendering of client components does not fail when the env is absent
 * during build. The actual API/OIDC clients are only constructed inside
 * client-side effects, where these getters are resolved.
 */

function readRequired(name: string, value: string | undefined): string {
  if (!value || value.trim() === '') {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        'Define it in the web app environment (see .env.example).',
    );
  }
  return value.trim();
}

/** API base URL, e.g. `http://localhost:3001`. */
export function getApiBaseUrl(): string {
  return readRequired('NEXT_PUBLIC_API_BASE_URL', process.env.NEXT_PUBLIC_API_BASE_URL);
}

/** Keycloak issuer base URL, e.g. `http://localhost:18080/realms/master`. */
export function getKeycloakIssuer(): string {
  return readRequired('NEXT_PUBLIC_KEYCLOAK_ISSUER', process.env.NEXT_PUBLIC_KEYCLOAK_ISSUER);
}

/** OIDC client id (public client, PKCE). */
export function getKeycloakClientId(): string {
  return readRequired(
    'NEXT_PUBLIC_KEYCLOAK_CLIENT_ID',
    process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID,
  );
}

/**
 * OIDC redirect URI registered for this client. Defaults to the app's
 * `/auth/callback` route on the configured app URL.
 */
export function getOidcRedirectUri(): string {
  const explicit = process.env.NEXT_PUBLIC_OIDC_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() ?? 'http://localhost:3000';
  return `${appUrl.replace(/\/$/, '')}/auth/callback`;
}

/** OAuth scopes requested (openid is required for OIDC). */
export function getOidcScope(): string {
  return process.env.NEXT_PUBLIC_OIDC_SCOPE?.trim() || 'openid profile email';
}
