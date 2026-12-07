/**
 * Organization member administration service (O-02).
 *
 * Typed tenant-scoped member management: listing, retrieval, role changes,
 * suspension, and reactivation. All operations run inside tenant-scoped
 * transactions so RLS restricts every query to the active tenant context.
 *
 * Security invariants:
 *   - The actor's identity and role are derived from the verified session
 *     and membership (via TenantGuard), never from client input.
 *   - Permission checks use the centralized RBAC policy.
 *   - The last active owner cannot be suspended, removed, or demoted.
 *   - Membership changes affect subsequent authorization checks immediately
 *     (the TenantGuard re-verifies membership on every request).
 *   - Cross-tenant member lookup or mutation is impossible: RLS scopes all
 *     queries to the active tenant context.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Role } from '@motionexai/contracts';
import { AuditAction, Roles } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext } from './rbac.service';
import { AuditService } from './audit.service';

/** UUID validator for membership IDs. */
const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** A minimal member profile as returned by the API. */
export interface MemberProfileResult {
  readonly membershipId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly role: Role;
  readonly status: string;
  readonly displayName: string;
  readonly email: string | null;
}

@Injectable()
export class MemberService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /**
   * List all members of the active tenant.
   *
   * Any active member can read the organization directory. The query runs
   * inside a tenant-scoped transaction; RLS restricts results to the active
   * tenant context.
   */
  async listMembers(actor: ActorContext): Promise<MemberProfileResult[]> {
    this.rbac.assertCanRead(actor);

    const memberships = await this.prisma.transactionWithTenant(actor.tenantId, (tx) =>
      tx.membership.findMany({
        where: { tenantId: actor.tenantId },
        select: {
          id: true,
          tenantId: true,
          userId: true,
          role: true,
          status: true,
          user: { select: { displayName: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
    );

    return memberships.map((m) => this.toProfile(m));
  }

  /**
   * Retrieve a single member by membership ID.
   *
   * The membership ID is validated as a UUID before any database operation.
   * RLS scopes the query to the active tenant, so cross-tenant lookups are
   * impossible (the row simply won't be visible).
   */
  async getMember(
    actor: ActorContext,
    membershipId: string,
  ): Promise<MemberProfileResult> {
    this.rbac.assertCanRead(actor);

    if (!UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    const membership = await this.prisma.transactionWithTenant(actor.tenantId, (tx) =>
      tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: {
          id: true,
          tenantId: true,
          userId: true,
          role: true,
          status: true,
          user: { select: { displayName: true, email: true } },
        },
      }),
    );

    if (!membership || membership.tenantId !== actor.tenantId) {
      throw new NotFoundException('Member not found');
    }

    return this.toProfile(membership);
  }

  /**
   * Change a member's role.
   *
   * Enforces:
   *   - The actor has permission to change the target's current role.
   *   - The new role is a valid non-owner role.
   *   - The last active owner cannot be demoted.
   *   - The membership change + audit event are atomic.
   */
  async changeRole(
    actor: ActorContext,
    membershipId: string,
    newRole: Role,
  ): Promise<{ membershipId: string; role: Role; status: string }> {
    if (!UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    // Validate the new role is assignable (non-owner).
    const assignableRole = this.rbac.validateAssignableRole(newRole);

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, tenantId: true, userId: true, role: true, status: true },
      });

      if (!membership || membership.tenantId !== actor.tenantId) {
        throw new NotFoundException('Member not found');
      }

      if (membership.status !== 'active') {
        throw new BadRequestException('Cannot change the role of a non-active member');
      }

      // Prevent demotion of the last active owner.
      if (membership.role === Roles.Owner) {
        const ownerCount = await tx.membership.count({
          where: { tenantId: actor.tenantId, role: Roles.Owner, status: 'active' },
        });
        if (ownerCount <= 1) {
          throw new ForbiddenException('The last active owner cannot be demoted');
        }
      }

      // Permission check against the target's current role.
      const targetRole = membership.role as Role;
      this.rbac.assertCanChangeRole(authorized, targetRole);
      this.rbac.assertCanChangeToRole(authorized, targetRole, assignableRole);

      const updated = await tx.membership.update({
        where: { id: membershipId, tenantId: actor.tenantId },
        data: { role: assignableRole },
        select: { id: true, role: true, status: true },
      });

      // Audit event atomically with the mutation.
      await this.audit.record(tx, authorized, 'member.role_changed', membership.id, {
        from: membership.role,
        to: assignableRole,
      });

      return { membershipId: updated.id, role: updated.role as Role, status: updated.status };
    });
  }

  /**
   * Suspend a member.
   *
   * Enforces:
   *   - The actor has permission to suspend the target.
   *   - The last active owner cannot be suspended.
   *   - The membership change + audit event are atomic.
   */
  async suspend(
    actor: ActorContext,
    membershipId: string,
  ): Promise<{ membershipId: string; status: string }> {
    if (!UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, tenantId: true, userId: true, role: true, status: true },
      });

      if (!membership || membership.tenantId !== actor.tenantId) {
        throw new NotFoundException('Member not found');
      }

      if (membership.status !== 'active') {
        throw new BadRequestException('Member is already suspended');
      }

      // Prevent suspension of the last active owner.
      if (membership.role === Roles.Owner) {
        const ownerCount = await tx.membership.count({
          where: { tenantId: actor.tenantId, role: Roles.Owner, status: 'active' },
        });
        if (ownerCount <= 1) {
          throw new ForbiddenException('The last active owner cannot be suspended');
        }
      }

      const targetRole = membership.role as Role;
      this.rbac.assertCanSuspend(authorized, targetRole);

      const updated = await tx.membership.update({
        where: { id: membershipId, tenantId: actor.tenantId },
        data: { status: 'suspended' },
        select: { id: true, status: true },
      });

      await retireMemberMedia(tx, actor.tenantId, membership.id);
      await tx.session.updateMany({
        where: { userId: membership.userId, currentTenantId: actor.tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.audit.record(tx, authorized, 'member.suspended', membership.id, {
        role: membership.role,
      });

      return { membershipId: updated.id, status: updated.status };
    });
  }

  /**
   * Reactivate a suspended member.
   *
   * Enforces:
   *   - The actor has permission to reactivate the target.
   *   - The membership change + audit event are atomic.
   */
  async reactivate(
    actor: ActorContext,
    membershipId: string,
  ): Promise<{ membershipId: string; status: string }> {
    if (!UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, tenantId: true, userId: true, role: true, status: true },
      });

      if (!membership || membership.tenantId !== actor.tenantId) {
        throw new NotFoundException('Member not found');
      }

      if (membership.status === 'active') {
        throw new BadRequestException('Member is already active');
      }
      if (membership.status !== 'suspended') {
        throw new BadRequestException('Only a suspended member can be reactivated');
      }

      const targetRole = membership.role as Role;
      this.rbac.assertCanReactivate(authorized, targetRole);

      const updated = await tx.membership.update({
        where: { id: membershipId, tenantId: actor.tenantId },
        data: { status: 'active' },
        select: { id: true, status: true },
      });

      await this.audit.record(tx, authorized, 'member.reactivated', membership.id, {
        role: membership.role,
      });

      return { membershipId: updated.id, status: updated.status };
    });
  }

  /** Permanently revoke workspace membership without deleting history. */
  async revoke(actor: ActorContext, membershipId: string): Promise<{ membershipId: string; status: string }> {
    if (!UUID_PATTERN.test(membershipId)) throw new BadRequestException('A valid membership ID (UUID) is required');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, tenantId: true, userId: true, role: true, status: true },
      });
      if (!membership || membership.tenantId !== actor.tenantId) throw new NotFoundException('Member not found');
      if (membership.status === 'revoked') return { membershipId: membership.id, status: 'revoked' };
      if (membership.status !== 'active' && membership.status !== 'suspended') {
        throw new BadRequestException('Only an active or suspended member can be revoked');
      }
      const targetRole = membership.role as Role;
      this.rbac.assertCanSuspend(authorized, targetRole);
      if (membership.role === Roles.Owner && membership.status === 'active') {
        const owners = await tx.membership.count({ where: { tenantId: actor.tenantId, role: Roles.Owner, status: 'active' } });
        if (owners <= 1) throw new ForbiddenException('The last active owner cannot be revoked');
      }
      const updated = await tx.membership.update({
        where: { id: membership.id, tenantId: actor.tenantId }, data: { status: 'revoked' }, select: { id: true, status: true },
      });
      await retireMemberMedia(tx, actor.tenantId, membership.id);
      await tx.session.updateMany({
        where: { userId: membership.userId, currentTenantId: actor.tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(tx, authorized, AuditAction.MemberRevoked, membership.id, { role: membership.role, previousStatus: membership.status });
      return { membershipId: updated.id, status: updated.status };
    });
  }

  /** Convert a Prisma membership with user select to a profile result. */
  private toProfile(
    m: {
      id: string;
      tenantId: string;
      userId: string;
      role: string;
      status: string;
      user: { displayName: string; email: string | null };
    },
  ): MemberProfileResult {
    return {
      membershipId: m.id,
      tenantId: m.tenantId,
      userId: m.userId,
      role: m.role as Role,
      status: m.status,
      displayName: m.user.displayName,
      email: m.user.email,
    };
  }
}
import { retireMemberMedia } from '../meetings/room-retirement';
