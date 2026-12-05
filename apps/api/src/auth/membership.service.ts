/**
 * Membership-based tenant verification (M3).
 *
 * The membership check is the single gate that grants a user access to a
 * tenant (ARCHITECTURE.md §D.2, ADR-004). Only an ACTIVE membership grants
 * access.
 *
 * Security model under Row Level Security: `memberships` is a tenant-owned,
 * RLS-protected table. To verify a membership for a claimed tenant we set the
 * transaction-scoped tenant context to that tenant (`SET LOCAL`), which makes
 * the isolation policy scope the read to that tenant. The query is ALWAYS
 * additionally filtered by the caller's own `userId`, so at most the caller's
 * own membership row in that tenant is returned. A caller with no active
 * membership in the tenant receives `null` and the guard fails closed — they
 * cannot enumerate other members because the WHERE filter is their own user id.
 *
 * The tenant context here is derived from the server-issued session's verified
 * tenant claim, never from a request body or query parameter.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/** Minimal membership view returned by verification. */
export interface VerifiedMembership {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly role: string;
  readonly status: string;
}

@Injectable()
export class MembershipService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Verify that `userId` holds an ACTIVE membership in `tenantId`.
   *
   * Returns the membership row when verified, or `null` when the user has no
   * active membership in that tenant (fail-closed). Runs inside a
   * tenant-scoped transaction so RLS scopes the read to `tenantId`.
   */
  async verifyActiveMembership(
    userId: string,
    tenantId: string,
  ): Promise<VerifiedMembership | null> {
    return this.prisma.transactionWithTenant(tenantId, (tx) =>
      tx.membership.findFirst({
        where: { userId, tenantId, status: 'active' },
        select: { id: true, tenantId: true, userId: true, role: true, status: true },
      }),
    );
  }

  /**
   * Load the caller's active membership in a tenant once tenant context is
   * established. Returns the tenant-scoped role (used by later RBAC work).
   */
  async getActiveMembership(
    userId: string,
    tenantId: string,
  ): Promise<VerifiedMembership | null> {
    return this.verifyActiveMembership(userId, tenantId);
  }
}
