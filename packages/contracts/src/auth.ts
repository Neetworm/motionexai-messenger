/**
 * Authentication and tenant-guard contract types (M3).
 *
 * These are the shared shapes for the OIDC session flow and the
 * membership-based tenant guard. They keep the API and the client packages
 * (auth-client, api-client) aligned on the session contract.
 */
import { API_BASE_PATH } from './version';

/** A resolved global identity (ADR-004): one identity across all tenants. */
export interface AuthenticatedIdentity {
  /** Local user id (application database). */
  readonly userId: string;
  /** Keycloak subject (`sub`) — the global identity key. */
  readonly keycloakSub: string;
  readonly email: string | null;
  /** Whether the email has been verified by the identity provider. */
  readonly emailVerified?: boolean;
  readonly displayName: string;
}

/**
 * Claims carried by an API-issued session token (HS256, signed by the API).
 *
 * The token is NOT the Keycloak access token. The API validates the OIDC token
 * against Keycloak at login and then issues this short-lived, tenant-scoped
 * session token so it controls session lifetime and revocation independently
 * of Keycloak (ADR-004).
 */
export interface SessionTokenClaims {
  /** Local user id. */
  readonly sub: string;
  /** Session record id (for revocation). */
  readonly sid: string;
  /** Current tenant id, or null when no tenant has been selected yet. */
  readonly tid: string | null;
  /** Issued-at (epoch seconds). */
  readonly iat: number;
  /** Expiry (epoch seconds). */
  readonly exp: number;
}

/** Payload returned by the session endpoint (Flow 1). */
export interface SessionResponse {
  /** The API-issued session token (send as `Authorization: Bearer <token>`). */
  readonly token: string;
  readonly tokenType: 'Bearer';
  /** Token expiry (epoch milliseconds). */
  readonly expiresAt: number;
  readonly identity: AuthenticatedIdentity;
  /**
   * Tenant switch hints. A user's memberships span multiple tenants, and the
   * `memberships` table is Row-Level-Security scoped per tenant, so a
   * cross-tenant listing is not permitted under the M2 RLS policy. Full
   * tenant discovery is provided by the workspace switcher (M4). At M3 the
   * client selects a tenant and calls `POST /v1/tenants/switch`, which
   * verifies the active membership server-side.
   */
  readonly tenantSwitchRequired: true;
}

/** Body for `POST /v1/tenants/switch` (Flow 2). */
export interface TenantSwitchRequest {
  /** The tenant (organization) id the client wants to enter. */
  readonly tenantId: string;
}

/** Result of a successful tenant switch. */
export interface TenantSwitchResponse {
  /** Re-issued session token now carrying the selected tenant claim. */
  readonly token: string;
  readonly tokenType: 'Bearer';
  readonly expiresAt: number;
  readonly tenantId: string;
}

/** Body for `POST /v1/tenants` (M4 workspace creation). */
export interface CreateWorkspaceRequest {
  /** Display name of the workspace to create. */
  readonly name: string;
}

/** A workspace (organization) the authenticated user is a member of. */
export interface WorkspaceSummary {
  /** The tenant (organization) id. */
  readonly tenantId: string;
  readonly name: string;
  readonly slug: string;
  /** The caller's tenant-scoped role in this workspace. */
  readonly role: string;
  /** The caller's membership status in this workspace. */
  readonly status: string;
}

/** Result of a successful workspace creation (M4). */
export interface CreateWorkspaceResponse {
  readonly organization: {
    readonly tenantId: string;
    readonly name: string;
    readonly slug: string;
    readonly status: string;
  };
  readonly membership: {
    readonly tenantId: string;
    readonly userId: string;
    readonly role: string;
    readonly status: string;
  };
}

/** Result of `GET /v1/tenants` (M4 workspace listing). */
export type WorkspaceListResponse = readonly WorkspaceSummary[];

/** Payload returned by the tenant-guarded `GET /v1/me` endpoint. */
export interface MeResponse {
  readonly identity: AuthenticatedIdentity;
  /** The verified tenant context established for this request. */
  readonly tenantId: string;
}

/** Authentication/session route paths (under the `/v1` prefix). */
export const AUTH_PATHS = {
  session: `${API_BASE_PATH}/auth/session`,
  logout: `${API_BASE_PATH}/auth/logout`,
  me: `${API_BASE_PATH}/me`,
  tenantSwitch: `${API_BASE_PATH}/tenants/switch`,
  workspaceCreate: `${API_BASE_PATH}/tenants`,
  workspaceList: `${API_BASE_PATH}/tenants`,
} as const;
