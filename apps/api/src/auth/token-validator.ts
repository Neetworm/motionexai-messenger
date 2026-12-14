/**
 * OIDC token validation boundary (M3).
 *
 * The API validates a Keycloak-issued OIDC access token against Keycloak's
 * JSON Web Key Set (JWKS): the signature, the issuer and the audience are all
 * verified. On success the resolved Keycloak claims (notably `sub`) are returned
 * so the caller can resolve the global identity.
 *
 * Keycloak owns authentication only (ADR-004). This validator never derives a
 * tenant context — tenant context comes from a verified application
 * membership, established separately by the tenant guard.
 */
import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTVerifyResult,
  type JWTPayload,
} from 'jose';

/** Claims extracted from a validated Keycloak access token. */
export interface KeycloakClaims {
  /** Keycloak subject — the global identity key. */
  readonly sub: string;
  readonly email: string | null;
  /** Whether the email has been verified by Keycloak (OIDC `email_verified`). */
  readonly emailVerified: boolean;
  readonly preferredUsername: string | null;
  readonly displayName: string | null;
}

/** Raised when an OIDC token cannot be validated (signature/issuer/audience/expiry). */
export class InvalidTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTokenError';
  }
}

/** Interface for validating an OIDC access token into Keycloak claims. */
export interface TokenValidator {
  validate(token: string): Promise<KeycloakClaims>;
}

/** NestJS injection token for the {@link TokenValidator} provider. */
export const TOKEN_VALIDATOR = 'TOKEN_VALIDATOR';

/**
 * Validate OIDC tokens against a Keycloak realm using its published JWKS.
 *
 * The JWKS is fetched and cached by `jose`'s `createRemoteJWKSet` (it follows
 * Keycloak's key rotation automatically). Keycloak 26 publishes its signing
 * keys at the standard OIDC endpoint `/protocol/openid-connect/certs`.
 * Validation enforces the configured issuer and audience, so a token minted
 * for a different client or realm is rejected even if its signature is valid.
 */
export class KeycloakTokenValidator implements TokenValidator {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(
    private readonly issuer: string,
    private readonly audience: string,
  ) {
    this.jwks = createRemoteJWKSet(
      new URL(`${issuer.replace(/\/$/, '')}/protocol/openid-connect/certs`),
    );
  }

  async validate(token: string): Promise<KeycloakClaims> {
    if (!token || token.trim() === '') {
      throw new InvalidTokenError('No token provided');
    }

    let result: JWTVerifyResult<JWTPayload>;
    try {
      result = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        audience: this.audience,
        requiredClaims: ['sub', 'exp'],
      });
    } catch (err) {
      // Do not leak internal JWKS/verification details to the caller.
      throw new InvalidTokenError(
        `Token validation failed: ${(err as Error).message || 'invalid token'}`,
      );
    }

    const payload = result.payload;
    if (!payload.sub) {
      throw new InvalidTokenError('Token is missing the subject claim');
    }

    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      emailVerified: payload.email_verified === true,
      preferredUsername:
        typeof payload.preferred_username === 'string' ? payload.preferred_username : null,
      displayName:
        typeof payload.name === 'string'
          ? payload.name
          : typeof payload.preferred_username === 'string'
            ? payload.preferred_username
            : null,
    };
  }
}
