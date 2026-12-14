/**
 * Department management contracts (O-03).
 *
 * Typed request/response shapes for tenant-scoped department administration.
 * Departments are organizational units within a tenant; managers are scoped
 * to explicitly assigned departments (a tenant-level manager role grants no
 * automatic authority over every department).
 */
import { API_BASE_PATH } from './version';
import type { Role } from './rbac';

/** A department within a tenant. */
export interface DepartmentView {
  readonly departmentId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active' | 'archived';
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Response for listing departments. */
export type DepartmentListResponse = readonly DepartmentView[];

/** Body for `POST /v1/departments`. */
export interface CreateDepartmentRequest {
  readonly name: string;
  readonly description?: string;
}

/** Response for creating a department. */
export interface CreateDepartmentResponse {
  readonly departmentId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active';
  readonly createdAt: number;
}

/** Body for `PATCH /v1/departments/:departmentId`. */
export interface UpdateDepartmentRequest {
  readonly name?: string;
  readonly description?: string | null;
}

/** Response for updating a department. */
export interface UpdateDepartmentResponse {
  readonly departmentId: string;
  readonly name: string;
  readonly description: string | null;
  readonly updatedAt: number;
}

/** Body for `POST /v1/departments/:departmentId/members`. */
export interface AddDepartmentMemberRequest {
  /** Membership ID of the organization member to add. */
  readonly membershipId: string;
}

/** Response for adding a department member. */
export interface AddDepartmentMemberResponse {
  readonly departmentId: string;
  readonly membershipId: string;
  readonly role: Role;
}

/** Body for `DELETE /v1/departments/:departmentId/members`. */
export interface RemoveDepartmentMemberRequest {
  readonly membershipId: string;
}

/** Response for removing a department member. */
export interface RemoveDepartmentMemberResponse {
  readonly departmentId: string;
  readonly membershipId: string;
}

/** Body for `POST /v1/departments/:departmentId/managers`. */
export interface AddDepartmentManagerRequest {
  readonly membershipId: string;
}

/** Response for adding a department manager. */
export interface AddDepartmentManagerResponse {
  readonly departmentId: string;
  readonly membershipId: string;
}

/** Body for `DELETE /v1/departments/:departmentId/managers`. */
export interface RemoveDepartmentManagerRequest {
  readonly membershipId: string;
}

/** Response for removing a department manager. */
export interface RemoveDepartmentManagerResponse {
  readonly departmentId: string;
  readonly membershipId: string;
}

/** Response for archiving a department. */
export interface ArchiveDepartmentResponse {
  readonly departmentId: string;
  readonly status: 'archived';
  readonly updatedAt: number;
}

/** Route paths for department management (under the `/v1` prefix). */
export const DEPARTMENT_PATHS = {
  list: `${API_BASE_PATH}/departments`,
  create: `${API_BASE_PATH}/departments`,
  detail: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}`,
  update: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}`,
  archive: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}/archive`,
  assignments: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}/assignments`,
  members: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}/members`,
  managers: (departmentId: string) => `${API_BASE_PATH}/departments/${departmentId}/managers`,
} as const;

/** Assignment IDs reference the tenant membership directory, not global users. */
export interface OrganizationalAssignmentListResponse {
  readonly members: readonly string[];
  readonly managers: readonly string[];
}
