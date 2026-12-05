import { describe, expect, it } from 'vitest';
import {
  API_BASE_PATH,
  API_VERSION,
  EVENT_SCHEMA_VERSION,
  EventType,
  type DomainEvent,
} from '../index';

describe('contracts/version', () => {
  it('exposes the v1 API base path', () => {
    expect(API_VERSION).toBe('v1');
    expect(API_BASE_PATH).toBe('/v1');
  });

  it('starts the event schema version at 1', () => {
    expect(EVENT_SCHEMA_VERSION).toBe(1);
  });
});

describe('contracts/events', () => {
  it('defines stable, unique event type strings', () => {
    const types = Object.values(EventType);
    expect(types).toContain('message.created');
    expect(new Set(types).size).toBe(types.length);
  });

  it('builds a valid domain event envelope', () => {
    const event: DomainEvent = {
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: EventType.MESSAGE_CREATED,
      tenantId: 'tenant-1',
      actorId: 'user-1',
      eventId: 'evt-1',
      occurredAt: new Date().toISOString(),
      payload: { messageId: 'msg-1' },
    };
    expect(event.type).toBe(EventType.MESSAGE_CREATED);
    expect(event.tenantId).toBe('tenant-1');
    expect(event.payload).toHaveProperty('messageId', 'msg-1');
  });
});
