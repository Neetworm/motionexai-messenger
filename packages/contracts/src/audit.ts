/**
 * Security audit event contracts (O-02 + O-03).
 *
 * Typed shapes for persisted audit events. Audit records never include
 * credentials, invitation secrets, or other sensitive data.
 */
import { API_BASE_PATH } from './version';

/** Audit action values for O-02 and O-03 mutations. */
export const AuditAction = {
  AccessPolicyUpdated: 'access.policy_updated',
  AccessPolicyDenied: 'access.policy_denied',
  AccessSessionRevoked: 'access.session_revoked',
  AccessPolicyRecovered: 'access.policy_recovered',
  MeetingCreated: 'meeting.created',
  MeetingEnded: 'meeting.ended',
  MeetingParticipantRemoved: 'meeting.participant_removed',
  MeetingResponseChanged: 'meeting.response_changed',
  // O-02
  MemberRoleChanged: 'member.role_changed',
  MemberSuspended: 'member.suspended',
  MemberReactivated: 'member.reactivated',
  MemberRevoked: 'member.revoked',
  AnnouncementCreated: 'announcement.created',
  AnnouncementEdited: 'announcement.edited',
  AnnouncementScheduled: 'announcement.scheduled',
  AnnouncementPublished: 'announcement.published',
  AnnouncementCancelled: 'announcement.cancelled',
  AnnouncementArchived: 'announcement.archived',
  AnnouncementExpired: 'announcement.expired',
  AnnouncementAcknowledged: 'announcement.acknowledged',
  TaskCreated: 'task.created',
  TaskEdited: 'task.edited',
  TaskReassigned: 'task.reassigned',
  TaskStarted: 'task.started',
  TaskSubmitted: 'task.submitted',
  TaskCompleted: 'task.completed',
  TaskApproved: 'task.approved',
  TaskRejected: 'task.rejected',
  TaskCancelled: 'task.cancelled',
  SpreadsheetCreated: 'spreadsheet.created',
  SpreadsheetRenamed: 'spreadsheet.renamed',
  SpreadsheetDeleted: 'spreadsheet.deleted',
  SpreadsheetShared: 'spreadsheet.shared',
  SpreadsheetRoleChanged: 'spreadsheet.role_changed',
  SpreadsheetAccessRevoked: 'spreadsheet.access_revoked',
  InvitationCreated: 'invitation.created',
  InvitationRevoked: 'invitation.revoked',
  InvitationAccepted: 'invitation.accepted',
  // O-03 — Department
  DepartmentCreated: 'department.created',
  DepartmentUpdated: 'department.updated',
  DepartmentArchived: 'department.archived',
  DepartmentMemberAdded: 'department.member_added',
  DepartmentMemberRemoved: 'department.member_removed',
  DepartmentManagerAdded: 'department.manager_added',
  DepartmentManagerRemoved: 'department.manager_removed',
  // O-03 — Team
  TeamCreated: 'team.created',
  TeamUpdated: 'team.updated',
  TeamArchived: 'team.archived',
  TeamMemberAdded: 'team.member_added',
  TeamMemberRemoved: 'team.member_removed',
  TeamManagerAdded: 'team.manager_added',
  TeamManagerRemoved: 'team.manager_removed',
  // O-03 — Channel
  ChannelCreated: 'channel.created',
  ChannelUpdated: 'channel.updated',
  ChannelArchived: 'channel.archived',
  ChannelMemberAdded: 'channel.member_added',
  ChannelMemberRemoved: 'channel.member_removed',
} as const;

export type AuditActionValue = (typeof AuditAction)[keyof typeof AuditAction];

/** A persisted audit event. */
export interface AuditEvent {
  readonly id: string;
  readonly tenantId: string;
  /** Actor's local user id (the member who performed the action). */
  readonly actorUserId: string;
  readonly action: AuditActionValue;
  /** Target identifier (membership id, invitation id, or user id). */
  readonly targetId: string;
  /** Timestamp of the event in epoch milliseconds. */
  readonly createdAt: number;
  /** Minimal safe metadata (no credentials, no tokens). */
  readonly metadata: Record<string, string>;
}

/** Route path for audit events (under the `/v1` prefix). */
export const AUDIT_PATHS = {
  list: `${API_BASE_PATH}/audit-events`,
} as const;
