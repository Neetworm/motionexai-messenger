/**
 * Channel management and membership contracts (O-03).
 *
 * Typed request/response shapes for tenant-scoped channels. Channels are
 * tenant-owned, can be public or private, and may be organization-wide,
 * department-scoped, or team-scoped. Private channels require explicit
 * membership; no organization role (including owner) automatically grants
 * access to private channel content.
 */
import { API_BASE_PATH } from './version';

/** Channel visibility. */
export const ChannelVisibility = {
  Public: 'public',
  Private: 'private',
} as const;

export type ChannelVisibilityValue = (typeof ChannelVisibility)[keyof typeof ChannelVisibility];

/** Channel status. */
export const ChannelStatus = {
  Active: 'active',
  Archived: 'archived',
} as const;

export type ChannelStatusValue = (typeof ChannelStatus)[keyof typeof ChannelStatus];

/** A channel within a tenant. */
export interface ChannelView {
  readonly channelId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly visibility: ChannelVisibilityValue;
  /** Department scope; null for organization-wide channels. */
  readonly departmentId: string | null;
  /** Team ID when the channel is team-scoped, or null. */
  readonly teamId: string | null;
  /** Whether this is the default General channel. */
  readonly isDefault: boolean;
  readonly status: ChannelStatusValue;
  /** Global User.id; null only for system-provisioned General. */
  readonly createdBy: string | null;
  readonly isJoined: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Response for listing channels. */
export type ChannelListResponse = readonly ChannelView[];

/** Body for `POST /v1/channels`. */
export interface CreateChannelRequest {
  readonly name: string;
  readonly description?: string;
  readonly visibility: ChannelVisibilityValue;
  /** Optional department scope. Null or omitted = organization-wide. */
  readonly departmentId?: string | null;
  /** Optional team scope. Must be within the same tenant and (if both set) the same department. */
  readonly teamId?: string | null;
}

/** Response for creating a channel. */
export interface CreateChannelResponse {
  readonly channelId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly visibility: ChannelVisibilityValue;
  readonly departmentId: string | null;
  readonly teamId: string | null;
  readonly isDefault: boolean;
  readonly status: ChannelStatusValue;
  /** Global User.id; null only for system-provisioned General. */
  readonly createdBy: string | null;
  readonly isJoined: boolean;
  readonly createdAt: number;
}

/** Body for `PATCH /v1/channels/:channelId`. */
export interface UpdateChannelRequest {
  readonly name?: string;
  readonly description?: string | null;
}

/** Response for updating a channel. */
export interface UpdateChannelResponse {
  readonly channelId: string;
  readonly name: string;
  readonly description: string | null;
  readonly updatedAt: number;
}

/** Response for archiving a channel. */
export interface ArchiveChannelResponse {
  readonly channelId: string;
  readonly status: ChannelStatusValue;
  readonly updatedAt: number;
}

/** Body for `POST /v1/channels/:channelId/join`. */
export interface JoinChannelRequest {}

/** Response for joining a channel. */
export interface JoinChannelResponse {
  readonly channelId: string;
  readonly membershipId: string;
  readonly status: 'active';
}

/** Body for `POST /v1/channels/:channelId/leave`. */
export interface LeaveChannelRequest {}

/** Response for leaving a channel. */
export interface LeaveChannelResponse {
  readonly channelId: string;
  readonly membershipId: string;
  readonly status: 'left';
}

/** Body for `POST /v1/channels/:channelId/members`. */
export interface AddChannelMemberRequest {
  /** Membership ID of the organization member to add. */
  readonly membershipId: string;
}

/** Response for adding a channel member. */
export interface AddChannelMemberResponse {
  readonly channelId: string;
  readonly membershipId: string;
}

/** Body for `DELETE /v1/channels/:channelId/members`. */
export interface RemoveChannelMemberRequest {
  readonly membershipId: string;
}

/** Response for removing a channel member. */
export interface RemoveChannelMemberResponse {
  readonly channelId: string;
  readonly membershipId: string;
}

/** Route paths for channel management (under the `/v1` prefix). */
export const CHANNEL_PATHS = {
  list: `${API_BASE_PATH}/channels`,
  create: `${API_BASE_PATH}/channels`,
  detail: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}`,
  update: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}`,
  archive: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}/archive`,
  join: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}/join`,
  leave: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}/leave`,
  members: (channelId: string) => `${API_BASE_PATH}/channels/${channelId}/members`,
} as const;

export interface ChannelMemberListResponse {
  readonly members: readonly string[];
  readonly isImplicit: boolean;
}
