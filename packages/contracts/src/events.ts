/**
 * Domain event type catalogue.
 *
 * These are the event types the outbox can emit. They are declared here so
 * producers and consumers share one source of truth. Event payloads evolve
 * additively within a schema version (see `DomainEvent`).
 */
export const EventType = {
  /** A conversation was created. */
  CONVERSATION_CREATED: 'conversation.created',
  /** A message was persisted and is ready for delivery. */
  MESSAGE_CREATED: 'message.created',
  /** A message was edited. */
  MESSAGE_UPDATED: 'message.updated',
  /** A message was deleted/redacted. */
  MESSAGE_DELETED: 'message.deleted',
  /** A membership changed (joined, left, suspended, revoked). */
  MEMBERSHIP_CHANGED: 'membership.changed',
  /** A role assignment changed. */
  ROLE_ASSIGNED: 'role.assigned',
  /** A meeting was created. */
  MEETING_CREATED: 'meeting.created',
  /** A meeting participant joined or left. */
  MEETING_PARTICIPANT_CHANGED: 'meeting.participant_changed',
  /** A notification was generated. */
  NOTIFICATION_CREATED: 'notification.created',
  /** A session or socket was revoked. */
  SESSION_REVOKED: 'session.revoked',
  /** A file attachment transitioned (uploaded, scanned, published). */
  ATTACHMENT_TRANSITIONED: 'attachment.transitioned',
} as const;

export type EventTypeValue = (typeof EventType)[keyof typeof EventType];

/** Event types that require an authenticated actor. */
export const ACTOR_REQUIRED_EVENTS: ReadonlySet<EventTypeValue> = new Set([
  EventType.MESSAGE_CREATED,
  EventType.MESSAGE_UPDATED,
  EventType.MESSAGE_DELETED,
  EventType.MEMBERSHIP_CHANGED,
  EventType.ROLE_ASSIGNED,
  EventType.MEETING_CREATED,
  EventType.SESSION_REVOKED,
]);
