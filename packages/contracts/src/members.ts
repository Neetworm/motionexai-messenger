/**
 * Organization member management contracts (O-02).
 *
 * Typed request/response shapes for tenant-scoped member administration.
 * All roles are assigned server-side; clients never assign roles directly.
 */
import { API_BASE_PATH } from './version';
import type { Role } from './rbac';

/** A minimal member profile returned by the API. */
export interface MemberProfile {
  /** The membership id. */
  readonly membershipId: string;
  /** The tenant (organization) id. */
  readonly tenantId: string;
  /** The local user id. */
  readonly userId: string;
  /** The tenant-scoped role. */
  readonly role: Role;
  /** The membership status (active/suspended). */
  readonly status: string;
  /** Display name (never credentials or unrelated global identities). */
  readonly displayName: string;
  /** Email address, if available (never credentials). */
  readonly email: string | null;
}

/** Response for listing organization members. */
export type MemberListResponse = readonly MemberProfile[];

/** Body for `PATCH /v1/members/:membershipId/role`. */
export interface ChangeMemberRoleRequest {
  /** The new role to assign. Must be a valid non-owner role. */
  readonly role: Role;
}

/** Response for a role change. */
export interface ChangeMemberRoleResponse {
  readonly membershipId: string;
  readonly role: Role;
  readonly status: string;
}

/** Response for suspending a member. */
export interface SuspendMemberResponse {
  readonly membershipId: string;
  readonly status: string;
}

/** Response for reactivating a member. */
export interface ReactivateMemberResponse {
  readonly membershipId: string;
  readonly status: string;
}

export interface RevokeMemberResponse {
  readonly membershipId: string;
  readonly status: string;
}

/** Route paths for member management (under the `/v1` prefix). */
export const MEMBER_PATHS = {
  list: `${API_BASE_PATH}/members`,
  detail: (membershipId: string) => `${API_BASE_PATH}/members/${membershipId}`,
  role: (membershipId: string) => `${API_BASE_PATH}/members/${membershipId}/role`,
  suspend: (membershipId: string) => `${API_BASE_PATH}/members/${membershipId}/suspend`,
  reactivate: (membershipId: string) =>
    `${API_BASE_PATH}/members/${membershipId}/reactivate`,
  revoke: (membershipId: string) => `${API_BASE_PATH}/members/${membershipId}/revoke`,
} as const;
