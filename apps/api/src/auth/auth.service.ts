/**
 * Authentication service (M3).
 *
 * Orchestrates the OIDC session flow (Flow 1) and the tenant switch flow
 * (Flow 2). It ties together token validation (Keycloak), global identity
 * resolution, session issuance and membership-based tenant verification.
 *
 * Security invariants:
 *   - The OIDC token is validated against Keycloak before any identity is
 *     resolved or session is issued.
 *   - Tenant context is derived from a verified active membership, never from
 *     a request body. The tenant id in a switch response is a result, not an
 *     input trusted on its own.
 *   - A tenant is only entered when the identity holds an ACTIVE membership and
 *     the tenant is active; otherwise the request fails closed with no data.
 */
import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { User } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  AuthenticatedIdentity,
  SessionResponse,
  TenantSwitchResponse,
} from '@motionexai/contracts';
import { IdentityService } from './identity.service';
import { MembershipService } from './membership.service';
import { SessionService } from './session.service';
import {
  InvalidTokenError,
  TOKEN_VALIDATOR,
  type TokenValidator,
} from './token-validator';
import { InvalidSessionTokenError } from './session-token';
import { checkAccessInTx, unknownNetwork } from '../conditional-access/access-enforcement';
import type { ClientNetwork } from '../conditional-access/ip-policy';

function toIdentity(user: User): AuthenticatedIdentity {
  return {
    userId: user.id,
    keycloakSub: user.keycloakSub,
    email: user.email,
    emailVerified: user.emailVerified,
    displayName: user.displayName,
  };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(TOKEN_VALIDATOR) private readonly tokenValidator: TokenValidator,
    private readonly identity: IdentityService,
    private readonly sessions: SessionService,
    private readonly memberships: MembershipService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Flow 1 — validate the OIDC token, resolve/create the global identity and
   * issue an API session token. No tenant context is established here.
   */
  async getSession(oidcToken: string): Promise<SessionResponse> {
    let claims;
    try {
      claims = await this.tokenValidator.validate(oidcToken);
    } catch (err) {
      if (err instanceof InvalidTokenError) {
        throw new UnauthorizedException('Invalid or expired token');
      }
      throw err;
    }

    const { user } = await this.identity.resolveOrCreate(claims);
    const issued = await this.sessions.issueSession({
      userId: user.id,
      keycloakSub: claims.sub,
    });

    return {
      token: issued.token,
      tokenType: 'Bearer',
      expiresAt: issued.expiresAt,
      identity: toIdentity(user),
      tenantSwitchRequired: true,
    };
  }

  /**
   * Flow 2 — verify an active membership for the requested tenant, bind the
   * session to it and re-issue the session token carrying the tenant claim.
   * The tenant id is validated against the membership and the tenant's state.
   */
  async switchTenant(sessionToken: string, tenantId: string, network: ClientNetwork = unknownNetwork): Promise<TenantSwitchResponse> {
    let validated;
    try {
      validated = await this.sessions.validate(sessionToken);
    } catch (err) {
      if (err instanceof InvalidSessionTokenError) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      throw err;
    }

    // Membership is the single gate. Fails closed (null) when the identity has
    // no active membership in the tenant.
    const membership = await this.memberships.verifyActiveMembership(
      validated.session.userId,
      tenantId,
    );
    if (!membership) {
      throw new ForbiddenException('No active membership in this tenant');
    }

    // The tenant (organization) is a global table; confirm it is active.
    const tenant = await this.prisma.organization.findUnique({
      where: { id: tenantId },
      select: { id: true, status: true },
    });
    if (!tenant || tenant.status !== 'active') {
      throw new ForbiddenException('Tenant is not available');
    }

    // Re-issue the session token bound to the verified tenant. bindTenant
    // re-validates the token internally, so a revocation between the check and
    // the bind is caught here.
    let reissued;
    try {
      reissued = await this.sessions.bindTenant(sessionToken, tenantId, async (tx, session) => (await checkAccessInTx(this.prisma, tx, {userId:session.userId,tenantId,sessionId:session.id,expectedTenantId:session.currentTenantId,role:"member"}, network)).allowed);
    } catch (err) {
      if (err instanceof InvalidSessionTokenError) throw new UnauthorizedException("Invalid or expired session");
      throw err;
    }
    return {
      token: reissued.token,
      tokenType: 'Bearer',
      expiresAt: reissued.expiresAt,
      tenantId,
    };
  }

  /** Revoke the caller's session (logout). Idempotent on the session record. */
  async logout(sessionToken: string): Promise<void> {
    try {
      await this.sessions.revoke(sessionToken);
    } catch (err) {
      if (err instanceof InvalidSessionTokenError) {
        // Logging out with an already-invalid session is not an error.
        return;
      }
      throw err;
    }
  }
}
