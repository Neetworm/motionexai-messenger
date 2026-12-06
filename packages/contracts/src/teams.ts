/**
 * Team management contracts (O-03).
 *
 * Typed request/response shapes for tenant-scoped team administration.
 * A team belongs to a department within the same tenant. Team managers are
 * scoped to explicitly assigned teams; a tenant-level manager role grants no
 * automatic authority over every team.
 */
import { API_BASE_PATH } from './version';
import type { Role } from './rbac';

/** A team within a department in a tenant. */
export interface TeamView {
  readonly teamId: string;
  readonly tenantId: string;
  readonly departmentId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active' | 'archived';
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Response for listing teams. */
export type TeamListResponse = readonly TeamView[];

/** Body for `POST /v1/teams`. */
export interface CreateTeamRequest {
  readonly departmentId: string;
  readonly name: string;
  readonly description?: string;
}

/** Response for creating a team. */
export interface CreateTeamResponse {
  readonly teamId: string;
  readonly tenantId: string;
  readonly departmentId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active';
  readonly createdAt: number;
}

/** Body for `PATCH /v1/teams/:teamId`. */
export interface UpdateTeamRequest {
  readonly name?: string;
  readonly description?: string | null;
}

/** Response for updating a team. */
export interface UpdateTeamResponse {
  readonly teamId: string;
  readonly name: string;
  readonly description: string | null;
  readonly updatedAt: number;
}

/** Body for `POST /v1/teams/:teamId/members`. */
export interface AddTeamMemberRequest {
  readonly membershipId: string;
}

/** Response for adding a team member. */
export interface AddTeamMemberResponse {
  readonly teamId: string;
  readonly membershipId: string;
  readonly role: Role;
}

/** Body for `DELETE /v1/teams/:teamId/members`. */
export interface RemoveTeamMemberRequest {
  readonly membershipId: string;
}

/** Response for removing a team member. */
export interface RemoveTeamMemberResponse {
  readonly teamId: string;
  readonly membershipId: string;
}

/** Body for `POST /v1/teams/:teamId/managers`. */
export interface AddTeamManagerRequest {
  readonly membershipId: string;
}

/** Response for adding a team manager. */
export interface AddTeamManagerResponse {
  readonly teamId: string;
  readonly membershipId: string;
}

/** Body for `DELETE /v1/teams/:teamId/managers`. */
export interface RemoveTeamManagerRequest {
  readonly membershipId: string;
}

/** Response for removing a team manager. */
export interface RemoveTeamManagerResponse {
  readonly teamId: string;
  readonly membershipId: string;
}

/** Response for archiving a team. */
export interface ArchiveTeamResponse {
  readonly teamId: string;
  readonly status: 'archived';
  readonly updatedAt: number;
}

/** Route paths for team management (under the `/v1` prefix). */
export const TEAM_PATHS = {
  list: `${API_BASE_PATH}/teams`,
  create: `${API_BASE_PATH}/teams`,
  detail: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}`,
  update: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}`,
  archive: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}/archive`,
  assignments: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}/assignments`,
  members: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}/members`,
  managers: (teamId: string) => `${API_BASE_PATH}/teams/${teamId}/managers`,
} as const;
