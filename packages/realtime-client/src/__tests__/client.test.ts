import { describe, expect, it } from 'vitest';
import { roomName } from '../index';

describe('realtime-client', () => {
  it('builds a tenant-scoped room name', () => {
    expect(roomName('tenant-1', 'conversation:c-1')).toBe('t:tenant-1:conversation:c-1');
  });

  it('keeps tenants isolated in room names', () => {
    const a = roomName('tenant-1', 'messages');
    const b = roomName('tenant-2', 'messages');
    expect(a).not.toBe(b);
    expect(a.startsWith('t:tenant-1:')).toBe(true);
    expect(b.startsWith('t:tenant-2:')).toBe(true);
  });
});
