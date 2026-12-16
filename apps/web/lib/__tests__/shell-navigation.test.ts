import { describe, expect, it } from 'vitest';
import { createShellHistoryState, isShellPage, mergeShellHistoryState, restoreShellNavigation, shellPageHref } from '../shell-navigation';
const conversationId = '55b418a8-6217-4b7b-9e66-a2f5903a9411';
const channelId = 'bb73116e-2020-4ebf-a89c-9405caf99b53';

describe('workspace shell navigation', () => {
  it('restores a supported direct route while keeping selected resource IDs out of the URL', () => {
    expect(restoreShellNavigation(null, 'messages', 'tenant-a')).toEqual({ page: 'messages', backStack: [], selectedResource: null });
    expect(shellPageHref('https://local.test/?token=should-be-cleared#top', 'messages')).toBe('/?page=messages#top');
  });

  it('restores refresh and browser history state only for the same workspace', () => {
    const state = createShellHistoryState('tenant-a', 'channels', ['home', 'messages'], { type: 'channel', id: channelId });
    expect(restoreShellNavigation(state, 'channels', 'tenant-a')).toEqual({ page: 'channels', backStack: ['home', 'messages'], selectedResource: { type: 'channel', id: channelId } });
    expect(restoreShellNavigation(state, 'channels', 'tenant-b')).toEqual({ page: 'home', backStack: [], selectedResource: null });
  });

  it('restores only valid resource types for their owning page and retains Next.js fields', () => {
    const state = createShellHistoryState('tenant-a', 'messages', [], { type: 'conversation', id: conversationId });
    expect(restoreShellNavigation(state, null, 'tenant-a').selectedResource).toEqual({ type: 'conversation', id: conversationId });
    expect(restoreShellNavigation({ ...state, selectedResource: { type: 'channel', id: channelId } }, null, 'tenant-a').selectedResource).toBeNull();
    expect(restoreShellNavigation({ ...state, selectedResource: { type: 'conversation', id: 'secret' } }, null, 'tenant-a').selectedResource).toBeNull();
    const merged = mergeShellHistoryState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['tree'] }, 'tenant-a', 'messages', [], { type: 'conversation', id: conversationId });
    expect(merged.__NA).toBe(true);
    expect(merged.__PRIVATE_NEXTJS_INTERNALS_TREE).toEqual(['tree']);
    expect(merged.selectedResource).toEqual({ type: 'conversation', id: conversationId });
  });

  it('falls back safely from invalid routes and corrupt history state', () => {
    expect(restoreShellNavigation(null, 'private-conversation-id', 'tenant-a')).toEqual({ page: 'home', backStack: [], selectedResource: null });
    expect(restoreShellNavigation({ motionexShell: true, tenantId: 'tenant-a', page: 'private-conversation-id', backStack: ['home', 'bad'] }, null, 'tenant-a'))
      .toEqual({ page: 'home', backStack: ['home'], selectedResource: null });
    expect(isShellPage('meetings')).toBe(true);
    expect(isShellPage('spreadsheets')).toBe(true);
    expect(restoreShellNavigation(null, 'spreadsheets', 'tenant-a')).toEqual({ page: 'spreadsheets', backStack: [], selectedResource: null });
    expect(restoreShellNavigation({ motionexShell: true, tenantId: 'tenant-a', page: 'spreadsheets', backStack: [], selectedResource: { type: 'spreadsheet', id: conversationId } }, null, 'tenant-a').selectedResource).toBeNull();
    expect(isShellPage('unknown')).toBe(false);
  });
});
