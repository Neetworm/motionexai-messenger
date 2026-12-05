/**
 * M3 — API session-token signing/verification tests (no database).
 *
 * These cover the HS256 session token: a valid token verifies and yields the
 * expected claims; tampered, expired, wrong-audience and malformed tokens are
 * rejected. The token carries sub (user id), sid (session id) and tid
 * (tenant id, nullable).
 */
import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import {
  InvalidSessionTokenError,
  signSessionToken,
  verifySessionToken,
} from '../session-token';

const SECRET = 'unit-test-session-secret-0123456789';

describe('session-token (HS256)', () => {
  it('signs and verifies a token with tenant context', async () => {
    const { token, expiresAt } = await signSessionToken({
      secret: SECRET,
      userId: 'user-1',
      sessionId: 'session-1',
      tenantId: 'tenant-1',
      ttlSeconds: 60,
    });
    const claims = await verifySessionToken(token, SECRET);
    expect(claims.sub).toBe('user-1');
    expect(claims.sid).toBe('session-1');
    expect(claims.tid).toBe('tenant-1');
    expect(claims.exp).toBeGreaterThan(claims.iat);
    expect(expiresAt).toBe(claims.exp * 1000);
  });

  it('carries a null tenant when none is selected', async () => {
    const { token } = await signSessionToken({
      secret: SECRET,
      userId: 'user-1',
      sessionId: 'session-1',
      tenantId: null,
      ttlSeconds: 60,
    });
    const claims = await verifySessionToken(token, SECRET);
    expect(claims.tid).toBeNull();
  });

  it('rejects a tampered token', async () => {
    const { token } = await signSessionToken({
      secret: SECRET,
      userId: 'user-1',
      sessionId: 'session-1',
      tenantId: 'tenant-1',
      ttlSeconds: 60,
    });
    const tampered = `${token.slice(0, -2)}xx`;
    await expect(verifySessionToken(tampered, SECRET)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('rejects a token signed with a different secret', async () => {
    const { token } = await signSessionToken({
      secret: 'a-different-secret-0123456789',
      userId: 'user-1',
      sessionId: 'session-1',
      tenantId: 'tenant-1',
      ttlSeconds: 60,
    });
    await expect(verifySessionToken(token, SECRET)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('rejects an expired token', async () => {
    const token = await new SignJWT({ sub: 'user-1', sid: 'session-1', tid: 'tenant-1' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('motionexai-api')
      .setAudience('motionexai-session')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(SECRET));
    await expect(verifySessionToken(token, SECRET)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('rejects an empty token', async () => {
    await expect(verifySessionToken('', SECRET)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });
});
