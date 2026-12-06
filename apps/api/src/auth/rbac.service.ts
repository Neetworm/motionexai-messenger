/**
 * RBAC permission policy (O-02).
 *
 * Centralized, typed tenant-scoped permission checks integrated with the
 * existing TenantGuard. Authorization is derived exclusively from
 * server-verified memberships — never from client-supplied roles or identities.
 *
 * Global Keycloak administrator privileges do NOT grant application
 * organization permissions. Access requires an active membership with the
 * appropriate tenant-scoped role.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Role } from '@motionexai/contracts';
import {
  canChangeRole as canChangeRolePolicy,
  canPerformAction,
  canManageInvitationRole,
  canSuspend as canSuspendPolicy,
  canReactivate as canReactivatePolicy,
  parseRole,
  Roles,
  type MemberAction,
} from '@motionexai/contracts';

/**
 * A verified actor's authorization context within a tenant.
 * Constructed from the TenantGuard's verified membership — never from
 * client-supplied data.
 */
export interface ActorContext {
  readonly userId: string;
  readonly tenantId: string;
  readonly role: Role;
}

/**
 * Throw a 403 when the actor lacks permission for the given action.
 * Returns void on success so callers can use it as a guard expression.
 */
function assertPermission(
  actor: ActorContext,
  action: MemberAction,
  targetRole?: Role,
): void {
  if (!canPerformAction(actor.role, action, targetRole)) {
    throw new ForbiddenException(
      `You do not have permission to perform this action in this workspace`,
    );
  }
}

export interface CurrentActorContext extends ActorContext {
  readonly membershipId: string;
}

@Injectable()
export class RbacService {
  /** Serialize administrative writes within a tenant, including invitation acceptance. */
  async lockTenant(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${tenantId}::text, 0))`;
  }

  /** Recheck active membership after acquiring the mutation lock. */
  async currentActor(tx: Prisma.TransactionClient, actor: ActorContext): Promise<CurrentActorContext> {
    await this.lockTenant(tx, actor.tenantId);
    const row = await tx.membership.findUnique({
      where: { uq_membership_tenant_user: { tenantId: actor.tenantId, userId: actor.userId } },
      select: { id: true, role: true, status: true },
    });
    const tenant = await tx.organization.findUnique({ where: { id: actor.tenantId }, select: { status: true } });
    const role = parseRole(row?.role);
    if (!role || row?.status !== 'active' || tenant?.status !== 'active') {
      throw new ForbiddenException('Active workspace membership required');
    }
    return { ...actor, role, membershipId: row.id };
  }

  assertCanManageInvitationRole(actor: ActorContext, role: Role): void {
    if (!canManageInvitationRole(actor.role, role)) throw new ForbiddenException('You cannot manage invitations for this role');
  }

  /** Assert the actor can perform the given action on a target role. */
  assertCan(actor: ActorContext, action: MemberAction, targetRole?: Role): void {
    assertPermission(actor, action, targetRole);
  }

  /** Assert the actor can read member profiles (any active member can). */
  assertCanRead(actor: ActorContext): void {
    assertPermission(actor, 'read');
  }

  /** Assert the actor can change a target member's role. */
  assertCanChangeRole(actor: ActorContext, targetCurrentRole: Role): void {
    if (actor.role === Roles.Owner) {
      assertPermission(actor, 'change_role', targetCurrentRole);
      return;
    }
    if (actor.role === Roles.Admin) {
      assertPermission(actor, 'change_role', targetCurrentRole);
    } else {
      throw new ForbiddenException(
        'You do not have permission to change member roles',
      );
    }
  }

  /**
   * Validate a role change from `currentRole` to `newRole` for the actor.
   * Returns true if allowed, throws 403 otherwise.
   */
  assertCanChangeToRole(
    actor: ActorContext,
    targetCurrentRole: Role,
    newRole: Role,
  ): void {
    if (!canChangeRolePolicy(actor.role, targetCurrentRole, newRole)) {
      throw new ForbiddenException(
        'You do not have permission to assign this role',
      );
    }
  }

  /** Assert the actor can suspend the target member. */
  assertCanSuspend(actor: ActorContext, targetRole: Role): void {
    if (!canSuspendPolicy(actor.role, targetRole)) {
      throw new ForbiddenException(
        'You do not have permission to suspend this member',
      );
    }
  }

  /** Assert the actor can reactivate the target member. */
  assertCanReactivate(actor: ActorContext, targetRole: Role): void {
    if (!canReactivatePolicy(actor.role, targetRole)) {
      throw new ForbiddenException(
        'You do not have permission to reactivate this member',
      );
    }
  }

  /** Assert the actor can create invitations. */
  assertCanCreateInvitation(actor: ActorContext): void {
    assertPermission(actor, 'create_invitation');
  }

  /** Assert the actor can list invitations. */
  assertCanListInvitations(actor: ActorContext): void {
    assertPermission(actor, 'list_invitations');
  }

  /** Assert the actor can revoke invitations. */
  assertCanRevokeInvitation(actor: ActorContext): void {
    assertPermission(actor, 'revoke_invitation');
  }

  /**
   * Validate that a role string is a valid non-owner role suitable for
   * invitation or role-change targets. Owner is never assignable through
   * generic role management or invitations.
   */
  validateAssignableRole(value: unknown): Role {
    const role = parseRole(value);
    if (!role || role === Roles.Owner) {
      throw new ForbiddenException(
        'The owner role cannot be assigned through this operation',
      );
    }
    return role;
  }
}
