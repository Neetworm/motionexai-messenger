/**
 * Membership-based tenant guard (M3).
 *
 * Applied to tenant-scoped endpoints. It:
 *   1. extracts the API session token from the `Authorization: Bearer` header,
 *   2. validates it end-to-end (signature, expiry, revocation) via
 *      `SessionService`, which also returns the authoritative session record,
 *   3. reads the tenant from the server-issued session's `currentTenantId`
 *      (never from a request body or query parameter),
 *   4. verifies an ACTIVE membership for the identity in that tenant via
 *      `MembershipService` (fail-closed),
 *   5. verifies the tenant (organization) is active and available,
 *   6. attaches the verified identity + tenant context to the request.
 *
 * Fail-closed: a missing/invalid/revoked session yields 401; a valid session
 * with no selected tenant yields 401 (TENANT_REQUIRED); a valid session whose
 * identity has no active membership in the tenant yields 403; a tenant that
 * is missing or not active yields 403. No tenant data is ever returned in a
 * denial.
 *
 * Error handling: only authentication failures (invalid/expired/revoked
 * session tokens) are mapped to HTTP 401. Unexpected database or
 * infrastructure errors are NOT disguised as authentication failures — they
 * propagate so the caller can surface a 500.
 */
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service';
import { SessionService } from './session.service';
import { MembershipService, type VerifiedMembership } from './membership.service';
import { InvalidSessionTokenError } from './session-token';
import { requestNetwork } from '../conditional-access/request-network';

/** The verified authentication/tenant context attached to a guarded request. */
export interface RequestAuthContext {
  readonly userId: string;
  readonly tenantId: string;
  readonly sessionId: string;
  readonly keycloakSub: string;
  readonly membership: VerifiedMembership;
}

/** Express request augmented with the verified auth context. */
export interface AuthedRequest extends Request {
  auth?: RequestAuthContext;
}

/**
 * Extract a Bearer token from the `Authorization` header.
 *
 * Strict, spec-aware parsing (RFC 7235 / RFC 7230):
 *   - Leading/trailing optional whitespace (OWS) is stripped.
 *   - The scheme and credentials are separated by one or more SP (U+0020)
 *     characters. Tabs and other whitespace are NOT valid separators.
 *   - Exactly two segments are required: the scheme and a non-empty token.
 *   - The scheme must be `Bearer` (case-insensitive).
 *   - The token must be a single non-whitespace run (`\S+`) — it may not
 *     contain spaces or additional segments.
 *
 * Rejected (return null): missing header, malformed scheme (e.g. `Basic …`),
 * empty token, extra segments (e.g. `Bearer a b`), tab-separated values, and
 * any value that does not match the strict `Bearer <token>` shape.
 */
export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  // Strip leading/trailing OWS per RFC 7230 §3.2.4.
  const trimmed = header.trim();
  // Scheme + one-or-more SP + a single non-whitespace token, end of string.
  const match = /^Bearer[ ]+(\S+)$/i.exec(trimmed);
  return match ? match[1] : null;
}

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly memberships: MembershipService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    let validated;
    try {
      validated = await this.sessions.validate(token, requestNetwork(req));
    } catch (err) {
      // ONLY authentication failures (invalid/expired/revoked session) map to
      // 401. Unexpected database/infrastructure errors propagate untouched so
      // they are not disguised as authentication failures.
      if (err instanceof InvalidSessionTokenError) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      throw err;
    }

    const { session } = validated;
    const tenantId = session.currentTenantId;
    if (!tenantId) {
      // Authenticated but no tenant selected yet — tenant-scoped access needs
      // a workspace. The client must call POST /v1/tenants/switch first.
      throw new UnauthorizedException('No tenant selected; switch to a workspace first');
    }

    const membership = await this.memberships.verifyActiveMembership(
      session.userId,
      tenantId,
    );
    if (!membership) {
      // Valid session, but the identity no longer holds an active membership in
      // the tenant (revoked/suspended/removed). Fail closed with no data.
      throw new ForbiddenException('No active membership in this tenant');
    }

    // Verify the tenant (organization) is active on EVERY tenant-scoped
    // request — a tenant deactivated after the session was bound must deny
    // access immediately. `organizations` is a global table.
    const tenant = await this.prisma.organization.findUnique({
      where: { id: tenantId },
      select: { status: true },
    });
    if (!tenant || tenant.status !== 'active') {
      throw new ForbiddenException('Tenant is not available');
    }

    req.auth = {
      userId: session.userId,
      tenantId,
      sessionId: session.id,
      keycloakSub: session.keycloakSub,
      membership,
    };
    return true;
  }
}
