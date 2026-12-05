/**
 * Typed configuration schema for the MotionexAI Messenger foundation.
 *
 * Each application declares the shape of its own configuration here. Later
 * milestones extend these types (database, identity, LiveKit, notifications)
 * without changing the validation approach.
 */

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface CommonConfig {
  readonly nodeEnv: string;
}

/** Database connection config for the API (Prisma runtime role). */
export interface DatabaseConfig {
  readonly url: string;
}

/**
 * Keycloak OIDC identity-provider configuration (ADR-004).
 *
 * The API validates OIDC access tokens against Keycloak's JWKS and checks the
 * issuer and audience. Keycloak owns authentication only; memberships and
 * tenant roles live in the application database.
 */
export interface KeycloakConfig {
  /**
   * Keycloak realm issuer base URL, e.g.
   * `http://127.0.0.1:18080/realms/master`. The JWKS URL is derived as
   * `<issuer>/protocol/openid-connect/certs` (Keycloak 26 standard OIDC
   * endpoint).
   */
  readonly issuer: string;
  /**
   * Expected token audience: the value the OIDC token's `aud` claim must
   * carry. This identifies the intended recipient of the token — the API
   * resource server — and is not necessarily the OIDC client id. Validation
   * rejects any token whose audience does not match this value.
   */
  readonly audience: string;
  /**
   * OIDC client identifier. This identifies the OIDC client that performs the
   * authorization-code-with-PKCE flow and obtains the tokens the API validates
   * — the web/desktop application (e.g. `motionexai-web`). The API itself is a
   * resource server: it validates tokens via `issuer` + `audience` and does not
   * initiate the OIDC flow, so this value documents the OIDC client and is not
   * consumed by the API's token-validation path.
   */
  readonly clientId: string;
}

/**
 * API session-token configuration.
 *
 * The API issues its own short-lived, tenant-scoped session tokens (HS256,
 * signed with `secret`) after validating the caller's OIDC token against
 * Keycloak. This keeps session lifetime and revocation under the API's
 * control, independent of Keycloak token expiry (ADR-004: revocations take
 * effect immediately from the application database).
 */
export interface SessionConfig {
  /** HMAC secret used to sign and verify API session tokens. Never hardcoded. */
  readonly secret: string;
  /** Session token lifetime in seconds. */
  readonly ttlSeconds: number;
}

/** Identity configuration consumed by the API authentication path. */
export interface IdentityConfig {
  readonly keycloak: KeycloakConfig;
  readonly session: SessionConfig;
}

export interface ApiConfig {
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly database: DatabaseConfig;
  readonly identity: IdentityConfig;
}

export interface WebConfig {
  readonly appUrl: string;
}

export interface WorkerConfig {
  readonly intervalMs: number;
}

/** Configuration consumed by the API application. */
export interface AppConfig {
  readonly common: CommonConfig;
  readonly api: ApiConfig;
}

/** Raw, untyped environment values. */
export type Env = Record<string, string | undefined>;
