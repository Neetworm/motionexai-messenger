/**
 * API session-token signing and verification (M3).
 *
 * The API issues its own short-lived session tokens (HS256) after validating
 * the caller's OIDC token against Keycloak. This is NOT the Keycloak access
 * token: it is a server-issued token whose lifetime and revocation the API
 * controls independently of Keycloak (ADR-004 — revocations take effect
 * immediately from the application database).
 *
 * The token carries the local user id (`sub`), the session record id (`sid`,
 * used for revocation) and the currently-selected tenant (`tid`, nullable).
 * The signature and expiry are verified here; revocation and the authoritative
 * tenant are checked against the session record by `SessionService`.
 */
import { SignJWT, jwtVerify } from 'jose';

/** Claims carried by an API session token. */
export interface SessionTokenClaims {
  /** Local user id. */
  readonly sub: string;
  /** Session record id. */
  readonly sid: string;
  /** Currently-selected tenant id, or null when none selected yet. */
  readonly tid: string | null;
  readonly iat: number;
  readonly exp: number;
}

/** Raised when a session token is missing, malformed, expired or unverifiable. */
export class InvalidSessionTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSessionTokenError';
  }
}

const SESSION_ISSUER = 'motionexai-api';
const SESSION_AUDIENCE = 'motionexai-session';

export interface SignSessionTokenParams {
  readonly secret: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly tenantId: string | null;
  readonly ttlSeconds: number;
}

/** Sign a new HS256 session token. Returns the token and its expiry (epoch ms). */
export async function signSessionToken(
  params: SignSessionTokenParams,
): Promise<{ token: string; expiresAt: number }> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = nowSeconds + params.ttlSeconds;
  const token = await new SignJWT({
    sub: params.userId,
    sid: params.sessionId,
    tid: params.tenantId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(expSeconds)
    .sign(new TextEncoder().encode(params.secret));

  return { token, expiresAt: expSeconds * 1000 };
}

/**
 * Verify an API session token's signature, issuer, audience and expiry.
 *
 * This checks the token is well-formed and unexpired. It does NOT check
 * revocation — that is authoritative in the session record and is performed by
 * `SessionService.validate`, which also returns the authoritative tenant.
 */
export async function verifySessionToken(
  token: string,
  secret: string,
): Promise<SessionTokenClaims> {
  if (!token || token.trim() === '') {
    throw new InvalidSessionTokenError('No session token provided');
  }
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
    });
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
      throw new InvalidSessionTokenError('Session token is missing required claims');
    }
    return {
      sub: payload.sub,
      sid: payload.sid,
      tid: typeof payload.tid === 'string' ? payload.tid : null,
      iat: typeof payload.iat === 'number' ? payload.iat : 0,
      exp: typeof payload.exp === 'number' ? payload.exp : 0,
    };
  } catch (err) {
    if (err instanceof InvalidSessionTokenError) throw err;
    throw new InvalidSessionTokenError(
      `Session token verification failed: ${(err as Error).message || 'invalid token'}`,
    );
  }
}
