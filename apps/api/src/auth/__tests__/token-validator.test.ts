/**
 * M3 — Keycloak token validation tests.
 *
 * These exercise the REAL `KeycloakTokenValidator` (jose + JWKS) against a
 * local in-process JWKS server. A real RSA key pair signs real RS256 tokens,
 * and the validator verifies signature, issuer and audience against the
 * published JWKS. No live Keycloak is required.
 */
import { createServer, type Server } from 'node:http';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
} from 'jose';
import {
  InvalidTokenError,
  KeycloakTokenValidator,
} from '../token-validator';

describe('KeycloakTokenValidator (JWKS)', () => {
  let server: Server;
  let issuer: string;
  let validator: KeycloakTokenValidator;
  let signingKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    signingKey = privateKey;
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';
    const jwks = { keys: [jwk] };

    server = createServer((req, res) => {
      // Serve the standard Keycloak 26 OIDC JWKS endpoint. The validator must
      // fetch signing keys from THIS path — serving a different path would let
      // the test reproduce an implementation mistake instead of detecting it.
      if (req.url && req.url.includes('/protocol/openid-connect/certs')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(jwks));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    issuer = `http://127.0.0.1:${port}/realms/master`;
    validator = new KeycloakTokenValidator(issuer, 'motionexai-api');
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function signToken(
    payload: Record<string, unknown>,
    opts: { issuer?: string; audience?: string; expiresIn?: string; kid?: string } = {},
  ): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: opts.kid ?? 'test-key-1' })
      .setIssuer(opts.issuer ?? issuer)
      .setAudience(opts.audience ?? 'motionexai-api')
      .setExpirationTime(opts.expiresIn ?? '1h')
      .sign(signingKey);
  }

  it('validates a well-formed token and returns the Keycloak claims', async () => {
    const token = await signToken({
      sub: 'kc-sub-1',
      email: 'alice@example.com',
      preferred_username: 'alice',
      name: 'Alice Example',
    });
    const claims = await validator.validate(token);
    expect(claims.sub).toBe('kc-sub-1');
    expect(claims.email).toBe('alice@example.com');
    expect(claims.preferredUsername).toBe('alice');
    expect(claims.displayName).toBe('Alice Example');
  });

  it('rejects a token with the wrong audience', async () => {
    const token = await signToken({ sub: 'kc-sub-1' }, { audience: 'some-other-client' });
    await expect(validator.validate(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects a token with the wrong issuer', async () => {
    const token = await signToken({ sub: 'kc-sub-1' }, { issuer: 'http://127.0.0.1:1/realms/other' });
    await expect(validator.validate(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects an expired token', async () => {
    const token = await signToken({ sub: 'kc-sub-1' }, { expiresIn: '-1s' });
    await expect(validator.validate(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects a malformed token', async () => {
    await expect(validator.validate('not-a-jwt')).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects an empty token', async () => {
    await expect(validator.validate('')).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects a token signed by a different key', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const token = await new SignJWT({ sub: 'kc-sub-1' })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: 'test-key-1' })
      .setIssuer(issuer)
      .setAudience('motionexai-api')
      .setExpirationTime('1h')
      .sign(privateKey);
    await expect(validator.validate(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });
});
