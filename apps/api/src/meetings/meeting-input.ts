import type { CreateMeetingRequest } from '@motionexai/contracts';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(x: unknown): x is string { return typeof x === 'string' && uuid.test(x); }
export function parseMeeting(input: unknown, now = Date.now()): CreateMeetingRequest {
  if (!input || typeof input !== 'object') throw new Error('Meeting details required');
  const b = input as Partial<CreateMeetingRequest>;
  if (typeof b.title !== 'string' || !b.title.trim() || b.title.trim().length > 200) throw new Error('Title must contain 1–200 characters');
  if (b.kind !== 'meeting' && b.kind !== 'audio' && b.kind !== 'video') throw new Error('Invalid meeting kind');
  if (!Array.isArray(b.participantMembershipIds) || b.participantMembershipIds.length > 24 || !b.participantMembershipIds.every(isUuid)) throw new Error('Select up to 24 valid participants');
  const ids = [...new Set(b.participantMembershipIds.map(x => x.toLowerCase()))];
  if (b.kind !== 'meeting' && ids.length === 0) throw new Error('Select at least one call recipient');
  if (b.scheduledAt !== undefined && (b.kind !== 'meeting' || typeof b.scheduledAt !== 'string' || !Number.isFinite(Date.parse(b.scheduledAt)) || Date.parse(b.scheduledAt) < now - 60000 || Date.parse(b.scheduledAt) > now + 366*86400000)) throw new Error('Invalid scheduled time');
  return { title: b.title.trim(), kind: b.kind, participantMembershipIds: ids, scheduledAt: b.scheduledAt };
}
export const LEASE_MS = 30000;
export const CALL_RING_MS = 60000;
export const TOKEN_TTL_SECONDS = 60;
export const RETIRED_ROOM_MS = 15 * 60 * 1000;
export function canChat(response: string, status: string, post: boolean): boolean {
  return response === 'accepted' && (post ? status === 'active' : ['scheduled','active','ended'].includes(status));
}
