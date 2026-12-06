/**
 * RBAC role and permission contracts (O-02).
 *
 * Centralized, typed tenant-scoped roles and the permission matrix. The
 * API enforces these server-side; the client never assigns roles.
 */

/** Tenant-scoped role names. Stored on `memberships.role`. */
export const Roles = {
  Owner: 'owner',
  Admin: 'admin',
  Manager: 'manager',
  Member: 'member',
} as const;

export type Role = (typeof Roles)[keyof typeof Roles];

/** All valid roles, in descending privilege order. */
export const ROLE_ORDER: readonly Role[] = [
  Roles.Owner,
  Roles.Admin,
  Roles.Manager,
  Roles.Member,
] as const;

/** Parse a string into a valid Role, or null if invalid. */
export function parseRole(value: unknown): Role | null {
  return typeof value === 'string' && (ROLE_ORDER as readonly string[]).includes(value)
    ? (value as Role)
    : null;
}

/**
 * The action a member management endpoint performs.
 * Used to check the actor's permission against the target member's role.
 */
export type MemberAction =
  | 'read' // view member profile
  | 'change_role' // change a member's role
  | 'suspend' // suspend a member
  | 'reactivate' // reactivate a suspended member
  | 'create_invitation' // create an invitation
  | 'list_invitations' // list invitations
  | 'revoke_invitation' // revoke an invitation
  // O-03 organizational actions
  | 'manage_department' // create/update/archive departments
  | 'manage_department_scope' // eligible for ordinary member assignment in scope
  | 'manage_team' // create/update/archive teams
  | 'manage_team_scope' // eligible for ordinary member assignment in scope
  | 'manage_channel' // create/update/archive channels
  | 'manage_channel_scope' // eligible for scoped channel administration (server checks assignment)
  | 'manage_channel_members' // add/remove channel members
  | 'join_channel' // join a public channel
  | 'leave_channel' // leave a channel
  | 'read_channel'; // view channel metadata (scoped to visibility)

/**
 * Permission matrix: given an actor's role, an action, and (optionally) the
 * target member's role, determine whether the actor is allowed.
 *
 * Rules:
 *   - owner: can administer non-owner targets; owner lifecycle is outside pilot scope.
 *   - admin: can manage managers and members (change_role, suspend, reactivate,
 *     create/list/revoke invitations). Cannot modify owners or admins.
 *   - manager/member: cannot perform any administrative mutation. Can only
 *     read the organization directory (active members).
 */
export function canPerformAction(
  actorRole: Role,
  action: MemberAction,
  targetRole?: Role,
): boolean {
  if (!parseRole(actorRole)) return false;
  switch (action) {
    case 'read':
      // Any active member can read the organization directory.
      return true;

    case 'change_role':
    case 'suspend':
    case 'reactivate':
      // Owner can act on any valid non-owner target.
      if (actorRole === Roles.Owner) return Boolean(targetRole && parseRole(targetRole) && targetRole !== Roles.Owner);
      // Admin can act on managers and members, never on owners or admins.
      if (actorRole === Roles.Admin) {
        if (!targetRole) return false;
        return targetRole === Roles.Manager || targetRole === Roles.Member;
      }
      return false;

    case 'create_invitation':
    case 'list_invitations':
    case 'revoke_invitation':
      // Owner and admin can manage invitations.
      return actorRole === Roles.Owner || actorRole === Roles.Admin;

    // Role-level eligibility is NOT resource authorization. The service must
    // verify current assignments, active scope and private-channel participation.
    case 'manage_department':
    case 'manage_team':
    case 'manage_channel':
      return actorRole === Roles.Owner || actorRole === Roles.Admin;

    case 'manage_department_scope':
    case 'manage_team_scope':
    case 'manage_channel_scope':
    case 'manage_channel_members':
      return actorRole === Roles.Owner || actorRole === Roles.Admin || actorRole === Roles.Manager;

    case 'join_channel':
    case 'leave_channel':
      // Any active member can join/leave public channels they're eligible for.
      // Private channels require explicit membership (enforced in service layer).
      return true;

    case 'read_channel':
      // Any active member can read channel metadata they're eligible to see.
      // Private channel visibility is enforced in the service layer.
      return true;

    default:
      return false;
  }
}

/**
 * Determine whether a role change from `currentRole` to `newRole` is allowed
 * for the given actor role.
 */
export function canChangeRole(
  actorRole: Role,
  targetCurrentRole: Role,
  targetNewRole: Role,
): boolean {
  // Never assign the owner role through generic role management.
  if (!parseRole(actorRole) || !parseRole(targetCurrentRole) || !parseRole(targetNewRole) ||
      targetCurrentRole === Roles.Owner || targetNewRole === Roles.Owner) return false;

  if (actorRole === Roles.Owner) {
    // Owner can change any non-owner to any non-owner role.
    return true;
  }

  if (actorRole === Roles.Admin) {
    // Admin can only modify managers and members.
    if (targetCurrentRole !== Roles.Manager && targetCurrentRole !== Roles.Member) {
      return false;
    }
    // Admin cannot promote to admin (only owner can).
    return targetNewRole === Roles.Manager || targetNewRole === Roles.Member;
  }

  return false;
}

/**
 * Determine whether an actor can suspend a target. The last active owner
 * cannot be suspended.
 */
export function canSuspend(actorRole: Role, targetRole: Role): boolean {
  return canPerformAction(actorRole, 'suspend', targetRole);
}

/**
 * Determine whether an actor can reactivate a target.
 */
export function canReactivate(actorRole: Role, targetRole: Role): boolean {
  return canPerformAction(actorRole, 'reactivate', targetRole);
}

/** Owner alone can issue or revoke admin invitations. */
export function canManageInvitationRole(actor: Role, target: Role): boolean {
  return canChangeRole(actor, Roles.Member, target);
}