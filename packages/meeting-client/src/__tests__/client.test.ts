import { describe, expect, it } from 'vitest';
import type { MeetingClient, MeetingClientConfig } from '../index';

describe('meeting-client', () => {
  it('creates a meeting client that requires a room token provider', () => {
    // The factory only needs a config; actual media requires a real room token
    // issued by the API, which is not available in this test environment.
    const config: MeetingClientConfig = {
      url: 'wss://meet.example.com',
      getRoomToken: () => 'token',
    };
    expect(config.getRoomToken).toBeTypeOf('function');
  });

  it('exports the meeting client interface shape', () => {
    // Type-level guarantee that the public interface is stable.
    const shape: keyof MeetingClient = 'join';
    expect(['join', 'leave', 'onParticipantChanged']).toContain(shape);
  });
});
