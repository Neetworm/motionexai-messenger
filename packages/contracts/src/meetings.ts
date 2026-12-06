export type MeetingKind = 'meeting' | 'audio' | 'video';
export type MeetingStatus = 'scheduled' | 'active' | 'ended' | 'cancelled';
export type MeetingResponse = 'invited' | 'accepted' | 'declined' | 'missed' | 'busy' | 'removed';
export interface MeetingParticipantView { membershipId: string; response: MeetingResponse; }
export interface MeetingView {
  id: string; tenantId: string; title: string; kind: MeetingKind; status: MeetingStatus;
  hostMembershipId: string; scheduledAt: string; endedAt: string | null; conversationId: string;
  participants: MeetingParticipantView[];
}
export interface CreateMeetingRequest { title: string; kind: MeetingKind; scheduledAt?: string; participantMembershipIds: string[]; }
export interface MeetingGrant { meetingId: string; tenantId: string; room: string; url: string; token: string; leaseId: string; }
export interface MeetingLease { leaseId: string; }
export const MEETING_PATH = '/meetings';
