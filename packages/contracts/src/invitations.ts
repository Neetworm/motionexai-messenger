/**
 * Secure employee invitation contracts (O-02).
 *
 * Typed request/response shapes for tenant-scoped invitation management.
 * Only token hashes are persisted; the raw token is returned once on creation.
 */
import { API_BASE_PATH } from './version';
import type { Role } from './rbac';

/** Invitation status values. */
export const InvitationStatus = {
  Pending: 'pending',
  Accepted: 'accepted',
  Revoked: 'revoked',
  Expired: 'expired',
} as const;

export type InvitationStatusValue = (typeof InvitationStatus)[keyof typeof InvitationStatus];

/** A minimal invitation view returned by the API (never includes the token hash). */
export interface InvitationView {
  readonly invitationId: string;
  readonly tenantId: string;
  /** Normalized target email address. */
  readonly targetEmail: string;
  /** The role the invitee would receive. Never owner. */
  readonly role: Role;
  readonly status: InvitationStatusValue;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** Response for listing invitations. */
export type InvitationListResponse = readonly InvitationView[];

/** Body for `POST /v1/invitations`. */
export interface CreateInvitationRequest {
  /** Normalized target email address. */
  readonly email: string;
  /** The role to grant. Must be a valid non-owner role. */
  readonly role: Role;
}

/**
 * Response for creating an invitation.
 *
 * The `invitationToken` is returned ONCE during creation so the authorized
 * inviter can share it. It is never stored in plaintext — only its hash is
 * persisted. The token is not returned by any subsequent endpoint.
 */
export interface CreateInvitationResponse {
  readonly invitationId: string;
  readonly tenantId: string;
  readonly targetEmail: string;
  readonly role: Role;
  readonly status: InvitationStatusValue;
  readonly expiresAt: number;
  /** The raw invitation token — returned once, never persisted or retrievable. */
  readonly invitationToken: string;
}

/** Current API bearer session plus this header are required on acceptance. */
export const INVITATION_OIDC_PROOF_HEADER = 'x-oidc-access-token' as const;

/** Body for `POST /v1/invitations/accept`. */
export interface AcceptInvitationRequest {
  /** The raw invitation token provided to the invitee. */
  readonly token: string;
}

/** Response for accepting an invitation. */
export interface AcceptInvitationResponse {
  readonly membershipId: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly role: Role;
  readonly status: string;
}

/** Response for revoking an invitation. */
export interface RevokeInvitationResponse {
  readonly invitationId: string;
  readonly status: InvitationStatusValue;
}

/** Route paths for invitation management (under the `/v1` prefix). */
export const INVITATION_PATHS = {
  create: `${API_BASE_PATH}/invitations`,
  list: `${API_BASE_PATH}/invitations`,
  accept: `${API_BASE_PATH}/invitations/accept`,
  revoke: (invitationId: string) => `${API_BASE_PATH}/invitations/${invitationId}/revoke`,
} as const;
