/**
 * Session lifecycle service (M3).
 *
 * Owns the creation, validation, tenant binding and revocation of
 * API-issued sessions. A session is a global identity record (see the
 * `sessions` table — not tenant-RLS-protected): it exists before and
 * independent of any tenant context, and carries the currently-selected
 * tenant so the tenant guard can re-verify membership on every request.
 *
 * Revocation is authoritative in the session record: `validate` rejects a
 * token whose session has been revoked or has expired, even if the token's
 * own signature and expiry are still valid. This makes revocation take effect
 * immediately, independent of Keycloak token expiry (ADR-004, Flow 12).
 */
import { Injectable } from '@nestjs/common';
import type { Session, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ConfigService } from '../config/config.service';
import { enforceTenantAccess } from '../conditional-access/access-enforcement';
import { AccessPolicyDeniedError } from '../conditional-access/access-error';
import type { ClientNetwork } from '../conditional-access/ip-policy';
import {
  InvalidSessionTokenError,
  signSessionToken,
  verifySessionToken,
  type SessionTokenClaims,
} from './session-token';

export interface IssueSessionParams {
  readonly userId: string;
  readonly keycloakSub: string;
  readonly tenantId?: string | null;
}

export interface IssuedSession {
  readonly token: string;
  readonly expiresAt: number;
  readonly session: Session;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Create a session record and issue a session token for it. */
  async issueSession(params: IssueSessionParams): Promise<IssuedSession> {
    const ttlSeconds = this.config.session.ttlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    const session = await this.prisma.session.create({
      data: {
        userId: params.userId,
        keycloakSub: params.keycloakSub,
        currentTenantId: params.tenantId ?? null,
        expiresAt,
      },
    });

    const { token, expiresAt: tokenExpiresAt } = await signSessionToken({
      secret: this.config.session.secret,
      userId: session.userId,
      sessionId: session.id,
      tenantId: session.currentTenantId,
      ttlSeconds,
    });

    return { token, expiresAt: tokenExpiresAt, session };
  }

  /**
   * Validate a session token end-to-end: verify the token signature/expiry,
   * load the session record, and reject it if the session is missing, revoked,
   * expired, or if the token's subject does not match the record.
   *
   * Returns the verified claims and the authoritative session record (whose
   * `currentTenantId` is the tenant the guard must use, not the token claim).
   */
  async validate(token: string, network?: ClientNetwork): Promise<{ claims: SessionTokenClaims; session: Session }> {
    const claims = await verifySessionToken(token, this.config.session.secret);

    const session = await this.prisma.session.findUnique({
      where: { id: claims.sid },
    });
    if (!session) {
      throw new InvalidSessionTokenError('Session record no longer exists');
    }
    if (session.userId !== claims.sub) {
      throw new InvalidSessionTokenError('Session token does not match its session record');
    }
    // Tenant binding is mutable on the server record. Previously issued tokens
    // must not follow that mutation into another workspace.
    if ((claims.tid ?? null) !== (session.currentTenantId ?? null)) {
      throw new InvalidSessionTokenError('Session token workspace binding is stale');
    }
    if (session.revokedAt) {
      throw new InvalidSessionTokenError('Session has been revoked');
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      throw new InvalidSessionTokenError('Session has expired');
    }

    if (network && session.currentTenantId) {
      // Role is resolved again under the tenant lock, never taken from a token.
      await enforceTenantAccess(this.prisma, {userId:session.userId,tenantId:session.currentTenantId,sessionId:session.id,expectedTenantId:session.currentTenantId,role:"member"}, network);
    }
    return { claims, session };
  }

  /**
   * Revoke a session by setting its `revoked_at`.
   *
   * Genuinely idempotent: uses a conditional `updateMany` so it is a no-op when
   * the session is already revoked or when the session record no longer exists.
   * A valid token whose session record has been deleted still revokes without
   * error. An invalid/expired token still raises `InvalidSessionTokenError`
   * (the caller decides whether that is an error — logout treats it as not).
   */
  async revoke(token: string): Promise<void> {
    const claims = await verifySessionToken(token, this.config.session.secret);
    await this.prisma.session.updateMany({
      where: { id: claims.sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Bind a session to a tenant and re-issue the session token carrying the new
   * tenant claim. Used by the tenant switch flow (Flow 2).
   *
   * Does NOT rely on JWT verification alone: it first runs the full
   * {@link validate} check (session exists, belongs to the token subject, is
   * not revoked, has not expired). The subsequent write is a conditional
   * `updateMany` guarded by `revokedAt IS NULL` and `expiresAt > now`, so a
   * session revoked or expired between the validation read and the write is
   * never rebound — the write affects zero rows and an
   * `InvalidSessionTokenError` is raised instead.
   *
   * Expiry consistency: the database session retains its original `expiresAt`
   * (binding does NOT extend it). The re-issued token's cryptographic expiry
   * is therefore capped at the remaining session lifetime — never the full
   * configured TTL — so the JWT never outlives its authoritative database
   * record. If no positive usable lifetime remains, binding is rejected.
   */
  async bindTenant(
    token: string,
    tenantId: string,
    authorize?: (tx: Prisma.TransactionClient, session: Session) => Promise<boolean>,
  ): Promise<{ token: string; expiresAt: number }> {
    const { session } = await this.validate(token);

    const update = { where: { id: session.id, userId: session.userId, currentTenantId: session.currentTenantId, revokedAt: null, expiresAt: { gt: new Date() } }, data: { currentTenantId: tenantId } };
    // Public tenant entry always supplies the authorization callback. The
    // low-level no-callback path remains for internal session lifecycle tests.
    const updated = authorize ? await this.prisma.transactionWithTenant(tenantId, async tx => {
      if (!await authorize(tx, session)) return null; // commit denial audit
      const result = await tx.session.updateMany(update);
      if (!result.count) throw new InvalidSessionTokenError("Session changed during workspace entry");
      return result;
    }) : await this.prisma.session.updateMany(update);
    if (updated === null) throw new AccessPolicyDeniedError();
    if (updated.count === 0) {
      // The session was revoked or expired between the validate read and this
      // write (concurrent revocation/expiry). Never rebind a dead session.
      throw new InvalidSessionTokenError('Session was revoked or expired');
    }

    // The new token's expiry must never exceed the authoritative database
    // session expiry. Use the remaining lifetime, not the full configured TTL.
    const remainingMs = session.expiresAt.getTime() - Date.now();
    if (remainingMs <= 0) {
      throw new InvalidSessionTokenError('Session has expired');
    }
    const remainingSeconds = Math.floor(remainingMs / 1000);

    return signSessionToken({
      secret: this.config.session.secret,
      userId: session.userId,
      sessionId: session.id,
      tenantId,
      ttlSeconds: remainingSeconds,
    });
  }
}
