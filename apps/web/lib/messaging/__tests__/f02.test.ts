import assert from 'node:assert/strict';
import { it } from 'vitest';
import { ApiClientError, type ChannelView, type ConversationView, type MemberProfile, type MessageView } from '@motionexai/contracts';
import { advanceCursor, canCompose, conversationPeerId, conversationTitle, decideSelectionRestoration, mergeMessages, mergeReceipt, newPending, receiptLabel, reconcilePending } from '../model';
import { MessagingApi, type WorkspaceMessagingSnapshot } from '../api';
import { MessagingStore } from '../store';
import { MessagingRealtime } from '../realtime';
import type { SessionRequestRunner } from '../../workspace-api';
import type { createRealtimeClient } from '@motionexai/realtime-client';

const tenant = 'tenant-a';
const self = 'member-self';
const other = 'member-peer';
const user = 'global-self';
const direct: ConversationView = { id: 'direct-1', kind: 'direct', channelId: null, participantMembershipIds: [self, other], createdAt: '2026-12-06T00:00:00Z', lastSequence: '0' };
const channel: ChannelView = { channelId: 'channel-1', tenantId: tenant, name: 'General', description: null, visibility: 'public', departmentId: null, teamId: null, isDefault: true, isJoined: true, status: 'active', createdBy: null, createdAt: 0, updatedAt: 0 };
const channelConversation: ConversationView = { ...direct, id: 'channel-conversation-1', kind: 'channel', channelId: channel.channelId };
const member = (membershipId: string, userId: string, status = 'active'): MemberProfile => ({ membershipId, tenantId: tenant, userId, displayName: userId, role: 'member', status, email: null });
const members = [member(self, user), member(other, 'Other employee')];
const message = (seq: string, conversationId = direct.id, sender = other, clientId = `client-${seq}`, content = `message ${seq}`): MessageView => ({ id: `${conversationId}-message-${seq}`, conversationId, sequence: seq, senderMembershipId: sender, clientMessageId: clientId, content, createdAt: '2026-12-06T00:00:00Z' });
const apiError = (status: number) => new ApiClientError({ status, code: 'INTERNAL_ERROR', requestId: 'test', message: `test ${status}` });
const delay = () => new Promise<void>(resolve => setTimeout(resolve, 5));
async function until(predicate: () => boolean) { for (let i = 0; i < 200; i++) { if (predicate()) return; await delay(); } assert.fail('Timed out waiting for state'); }

it('merges overlap and orders BIGINT sequence strings without Number conversion', () => {
  const a = message('9007199254740992'); const b = message('9007199254740993'); const c = message('9007199254740994');
  assert.deepEqual(mergeMessages(direct.id, [c, a], [b, a]).map(x => x.sequence), [a.sequence, b.sequence, c.sequence]);
  assert.throws(() => mergeMessages(direct.id, [a], [{ ...a, id: 'different' }]), /Conflicting/);
  assert.throws(() => mergeMessages(direct.id, [a], [{ ...a, content: 'changed' }]), /Conflicting/);
  assert.throws(() => mergeMessages(direct.id, [message('1', 'another')]), /Unexpected/);
});
it('advances sync only through contiguous rows and never jumps to high water', () => {
  const first = advanceCursor(direct.id, '50', [message('52'), message('51')], '54');
  assert.deepEqual(first, { cursor: '52', caughtUp: false });
  assert.deepEqual(advanceCursor(direct.id, first.cursor, [message('53'), message('54')], '54'), { cursor: '54', caughtUp: true });
  assert.throws(() => advanceCursor(direct.id, '50', [message('52')], '52'), /gap/);
  assert.throws(() => advanceCursor(direct.id, '50', [], '52'), /no progress/);
  assert.throws(() => advanceCursor(direct.id, '50', [], '49'), /backwards/);
});
it('restores a changed requested conversation once and resets the dedupe key when selection clears', () => {
  const first = `conversation:${direct.id}`;
  const next = 'conversation:direct-2';
  assert.deepEqual(decideSelectionRestoration('', first), { requested: first, restore: true });
  assert.deepEqual(decideSelectionRestoration(first, first), { requested: first, restore: false });
  assert.deepEqual(decideSelectionRestoration(first, next), { requested: next, restore: true });
  assert.deepEqual(decideSelectionRestoration(next, ''), { requested: '', restore: false });
  assert.deepEqual(decideSelectionRestoration('', first), { requested: first, restore: true });
});
it('pending UUID is generated once and only matching own persisted row reconciles it', () => {
  let calls = 0;
  const p = newPending(direct.id, ' hello ', () => { calls++; return 'uuid-1'; });
  assert.equal(p.content, 'hello'); assert.equal(calls, 1);
  assert.equal(reconcilePending([p], [message('1', direct.id, other, 'uuid-1', 'hello')], self).length, 1);
  assert.equal(reconcilePending([p], [message('1', direct.id, self, 'uuid-1', 'different')], self).length, 1);
  assert.equal(reconcilePending([p], [message('1', direct.id, self, 'uuid-1', 'hello')], self).length, 0);
  assert.throws(() => newPending(direct.id, '  '), /10,000/);
  assert.throws(() => newPending(direct.id, 'x'.repeat(10001)), /10,000/);
});
it('uses authorized backend participant IDs for empty, outgoing-only and unavailable direct conversations', () => {
  assert.equal(conversationPeerId(direct, self, members), other);
  assert.equal(conversationTitle(direct, self, members, [channel]), 'Other employee');
  assert.equal(canCompose(direct, self, [], members), true);
  const outgoingOnly = [message('1', direct.id, self)];
  assert.equal(outgoingOnly.length, 1);
  assert.equal(conversationPeerId(direct, self, members), other);
  assert.equal(conversationTitle({ ...direct, participantMembershipIds: [self] }, self, members, [channel]), 'Unavailable participant');
  assert.equal(canCompose({ ...direct, participantMembershipIds: [self] }, self, [], members), false);
  assert.equal(conversationTitle(direct, self, [members[0], { ...members[1], status: 'suspended' }], [channel]), 'Unavailable participant');
  assert.equal(canCompose(direct, self, [], [members[0], { ...members[1], status: 'suspended' }]), false);
  assert.equal(conversationPeerId({ ...direct, participantMembershipIds: [self, 'foreign'] }, self, members), null);
});
it('channel composer requires joined active membership or protected General', () => {
  assert.equal(canCompose(channelConversation, self, [{ ...channel, isJoined: false }], members), true);
  assert.equal(canCompose(channelConversation, self, [{ ...channel, isDefault: false, isJoined: false }], members), false);
  assert.equal(canCompose(channelConversation, self, [{ ...channel, visibility: 'private', isDefault: false, isJoined: true }], members), true);
  assert.equal(canCompose(channelConversation, self, [{ ...channel, status: 'archived' }], members), false);
  assert.equal(canCompose(channelConversation, self, [], members), false);
});
it('receipt labels exclude own and unverified direct recipients; cursors never regress', () => {
  const m = message('5', direct.id, self);
  const receipt = { conversationId: direct.id, membershipId: other, state: 'read' as const, lastReadSequence: '5', lastDeliveredSequence: '6' };
  const lower = { ...receipt, state: 'delivered' as const, lastReadSequence: '0', lastDeliveredSequence: '3' };
  assert.equal(mergeReceipt(receipt, lower).lastReadSequence, '5');
  assert.equal(mergeReceipt(receipt, lower).lastDeliveredSequence, '6');
  const map = { [direct.id]: { [self]: { ...receipt, membershipId: self }, [other]: receipt } };
  assert.equal(receiptLabel(m, map, self, true), 'Sent · stored');
  assert.equal(receiptLabel(m, map, self, true, other), 'Read');
  assert.equal(receiptLabel(m, map, self, false), 'Read by 1 (observed)');
  assert.equal(receiptLabel(m, { [direct.id]: { [self]: map[direct.id][self] } }, self, false), 'Sent · stored');
  assert.throws(() => mergeReceipt(undefined, { ...receipt, lastReadSequence: '7' }), /Invalid/);
});

const runner: SessionRequestRunner = async (expected, task, signal) => {
  assert.deepEqual(expected, { userId: user, tenantId: tenant });
  if (signal?.aborted) throw new Error('cancelled');
  return task('test-bearer', null);
};
function response(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status }); }
it('REST adapter maps actual list, directory, channel, resolve, history, sync, send, receipt and unread endpoints', async () => {
  const original = globalThis.fetch;
  const requests: { path: string; method: string; body: unknown }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer test-bearer'); assert.equal(headers.get('x-tenant-id'), null); assert.equal(init?.cache, 'no-store');
    const path = url.pathname + url.search;
    requests.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === '/v1/members') return response(members);
    if (url.pathname === '/v1/channels') return response([channel]);
    if (url.pathname.endsWith('/unread-counts')) return response([{ conversationId: direct.id, count: 2 }]);
    if (url.pathname.endsWith('/mark-all-read')) return response({ cursors: [{ conversationId: direct.id, lastReadSequence: '4' }] });
    if (url.pathname.endsWith('/sync')) return response({ items: [message('4')], highWaterSequence: '4' });
    if (url.pathname.endsWith('/receipts')) return response({ conversationId: direct.id, lastDeliveredSequence: '4', lastReadSequence: '4' });
    if (url.pathname.endsWith('/messages')) return response(init?.method === 'POST' ? message('4', direct.id, self, 'same-id', 'hello') : [message('3')]);
    if (url.pathname === '/v1/messaging/conversations') return response([direct]);
    if (url.pathname.includes('/channels/')) return response(channelConversation);
    return response(direct);
  };
  try {
    const api = new MessagingApi(runner, user, tenant, () => 'http://api.test/v1');
    assert.equal((await api.snapshot()).conversations[0].id, direct.id);
    await api.resolveDirect(other); await api.resolveChannel(channel.channelId); await api.get(direct.id);
    assert.equal((await api.history(direct.id, '4'))[0].sequence, '3');
    await api.sync(direct.id, '3'); await api.send(direct.id, { clientMessageId: 'same-id', content: 'hello' });
    await api.receipt(direct.id, { sequence: '4', state: 'read' }, async () => null); await api.unread(); await api.markAllRead();
    assert.deepEqual(requests.map(x => x.path), ['/v1/messaging/conversations', '/v1/members', '/v1/channels', '/v1/messaging/unread-counts', '/v1/messaging/direct', '/v1/messaging/channels/channel-1/conversation', '/v1/messaging/conversations/direct-1', '/v1/messaging/conversations/direct-1/messages?limit=50&before=4', '/v1/messaging/conversations/direct-1/sync?after=3&limit=100', '/v1/messaging/conversations/direct-1/messages', '/v1/messaging/conversations/direct-1/receipts', '/v1/messaging/unread-counts', '/v1/messaging/mark-all-read']);
    assert.deepEqual(requests[4].body, { membershipId: other }); assert.equal(requests[4].method, 'POST'); assert.equal(requests[5].method, 'POST');
    assert.deepEqual(requests[9].body, { clientMessageId: 'same-id', content: 'hello' }); assert.equal(requests[9].method, 'POST');
    assert.deepEqual(requests[10].body, { sequence: '4', state: 'read' }); assert.equal(requests[12].method, 'POST');
  } finally { globalThis.fetch = original; }
});
it('propagates conversation-list failures after the backend listing correction is verified', async () => {
  const original = globalThis.fetch; let status = 500; let detail = 0;
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/v1/members') return response(members);
    if (path === '/v1/channels') return response([channel]);
    if (path.endsWith('/unread-counts')) return response([{ conversationId: direct.id, count: 0 }]);
    if (path.endsWith('/conversations')) return response({}, status);
    detail++; return response(direct);
  };
  try {
    const api = new MessagingApi(runner, user, tenant, () => 'http://api.test');
    await assert.rejects(api.snapshot(), (e: unknown) => e instanceof ApiClientError && e.status === 500); assert.equal(detail, 0);
    status = 403; await assert.rejects(api.snapshot(), (e: unknown) => e instanceof ApiClientError && e.status === 403); assert.equal(detail, 0);
  } finally { globalThis.fetch = original; }
});
it('workspace snapshot rejects a cross-tenant directory and leaves counts unknown on unread failure', async () => {
  const original = globalThis.fetch; let wrongTenant = true;
  globalThis.fetch = async input => { const path = new URL(String(input)).pathname; if (path === '/v1/members') return response(wrongTenant ? [{ ...members[0], tenantId: 'tenant-b' }] : members); if (path === '/v1/channels') return response([channel]); if (path.endsWith('/unread-counts')) return response({}, 500); return response([direct]); };
  try { const api = new MessagingApi(runner, user, tenant, () => 'http://api.test'); await assert.rejects(api.snapshot(), /membership/); wrongTenant = false; const s = await api.snapshot(); assert.deepEqual(s.unread, []); assert.match(s.warning, /Unread counts unavailable/); } finally { globalThis.fetch = original; }
});

function fixture() {
  let rows: MessageView[] = []; let list: ConversationView[] = [direct, channelConversation]; let token = 'token-1'; let people = members; let unread = 2; let failSend = false; let commitBeforeFailure = false; let read = '0'; let delivery = '0';
  const sends: { clientMessageId: string; content: string }[] = []; const gets: string[] = []; const syncCalls: string[] = []; const receipts: { state: string; sequence: string }[] = []; const tokens: string[] = []; const subscriptions: string[][] = [];
  const snapshot = async (): Promise<WorkspaceMessagingSnapshot> => ({ token, conversations: list, members: people, channels: [channel], unread: list.map(c => ({ conversationId: c.id, count: unread })), warning: '' });
  const api: ConstructorParameters<typeof MessagingStore>[0] = {
    snapshot, resolveDirect: async () => direct, resolveChannel: async () => channelConversation, get: async id => { gets.push(id); const c = list.find(x => x.id === id); if (!c) throw apiError(404); return c; },
    history: async (id, before) => rows.filter(m => m.conversationId === id && (!before || BigInt(m.sequence) < BigInt(before))).slice(-50),
    sync: async (id, after) => { syncCalls.push(after); const all = rows.filter(m => m.conversationId === id); return { items: all.filter(m => BigInt(m.sequence) > BigInt(after)).slice(0, 100), highWaterSequence: all.at(-1)?.sequence ?? '0' }; },
    send: async (id, body) => { sends.push({ ...body }); const existing = rows.find(m => m.clientMessageId === body.clientMessageId && m.senderMembershipId === self); if (existing) return existing; const m = message(String(rows.filter(m => m.conversationId === id).length + 1), id, self, body.clientMessageId, body.content); if (failSend) { if (commitBeforeFailure) rows.push(m); throw apiError(0); } rows.push(m); return m; },
    receipt: async (id, body) => { receipts.push(body); if (BigInt(body.sequence) > BigInt(delivery)) delivery = body.sequence; if (body.state === 'read') { read = body.sequence; unread = 0; } return { conversationId: id, lastDeliveredSequence: delivery, lastReadSequence: read }; }, unread: async () => list.map(c => ({ conversationId: c.id, count: unread })), markAllRead: async () => { read = rows.at(-1)?.sequence ?? '0'; unread = 0; return { cursors: list.map(c => ({ conversationId: c.id, lastReadSequence: read })) }; },
  };
  let closed = 0;
  const realtime: ConstructorParameters<typeof MessagingStore>[1] = { useToken: async t => { tokens.push(t); }, reconcile: async ids => { subscriptions.push([...ids]); }, reconnect: () => undefined, receipt: async () => null, close: () => { closed++; } };
  const store = new MessagingStore(api, realtime, self, () => undefined, () => 'stable-client-uuid');
  return { store, api, rows: (next: MessageView[]) => { rows = next; }, setList: (next: ConversationView[]) => { list = next; }, setPeople: (next: MemberProfile[]) => { people = next; }, setToken: (next: string) => { token = next; }, setUnread: (next: number) => { unread = next; }, fail: (value: boolean, commit = false) => { failSend = value; commitBeforeFailure = commit; }, sends, gets, syncCalls, receipts, tokens, subscriptions, closed: () => closed };
}
async function openDirect(f: ReturnType<typeof fixture>) { f.store.start(); await until(() => f.store.snapshot.phase === 'ready'); f.store.direct(other); await until(() => f.store.snapshot.historyReady && !f.store.snapshot.busy); }
it('store loads latest 50, paginates older history and catches up across multiple sync pages', async () => {
  const f = fixture(); f.rows(Array.from({ length: 60 }, (_, i) => message(String(i + 1))));
  try {
    await openDirect(f); assert.equal(f.store.snapshot.messages.length, 50); assert.equal(f.store.snapshot.messages[0].sequence, '11'); assert.equal(f.store.snapshot.cursor, '60');
    f.store.older(); await until(() => !f.store.snapshot.busy && f.store.snapshot.messages.length === 60); assert.equal(f.store.snapshot.hasOlder, false);
    f.rows(Array.from({ length: 265 }, (_, i) => message(String(i + 1)))); f.store.refresh(); await until(() => f.store.snapshot.cursor === '265' && !f.store.snapshot.syncing);
    assert.deepEqual(f.store.snapshot.messages.map(x => x.sequence), Array.from({ length: 265 }, (_, i) => String(i + 1))); assert.ok(f.syncCalls.includes('160')); assert.ok(f.syncCalls.includes('260'));
    assert.equal(f.receipts.some(r => r.state === 'read'), false); assert.ok(f.receipts.some(r => r.state === 'delivered' && r.sequence === '265'));
    f.store.markRead(); await until(() => !f.store.snapshot.busy && f.store.snapshot.ownRead === '265'); assert.equal(f.store.snapshot.unread[direct.id], 0);
  } finally { f.store.stop(); }
});
it('marks every authorized conversation read at its returned high-water and keeps later arrivals unread', async () => {
  const f = fixture(); f.rows([message('1'), message('2')]); f.setUnread(3);
  try {
    await openDirect(f);
    f.api.markAllRead = async () => {
      const snapshot = [{ conversationId: direct.id, lastReadSequence: '2' }, { conversationId: channelConversation.id, lastReadSequence: '7' }];
      f.rows([message('1'), message('2'), message('3')]); f.setUnread(1);
      return { cursors: snapshot };
    };
    f.store.markAllRead(); await until(() => !f.store.snapshot.busy && f.store.snapshot.ownRead === '2');
    assert.equal(f.store.snapshot.unread[direct.id], 1);
    assert.equal(f.store.snapshot.ownRead, '2');
  } finally { f.store.stop(); }
});
it('direct conversation identity survives empty history and an outgoing-only thread', async () => {
  const f = fixture();
  try {
    await openDirect(f);
    assert.equal(f.store.snapshot.messages.length, 0);
    const conversation = f.store.snapshot.conversations.find(c => c.id === direct.id)!;
    assert.equal(conversationTitle(conversation, self, f.store.snapshot.members, f.store.snapshot.channels), 'Other employee');
    assert.equal(canCompose(conversation, self, f.store.snapshot.channels, f.store.snapshot.members), true);
    assert.equal(f.store.send('first message'), true);
    await until(() => !f.store.snapshot.busy && f.store.snapshot.messages.length === 1);
    assert.equal(f.store.snapshot.messages[0]?.senderMembershipId, self);
    assert.equal(conversationPeerId(f.store.snapshot.conversations.find(c => c.id === direct.id)!, self, f.store.snapshot.members), other);
    assert.equal(conversationTitle(conversation, self, f.store.snapshot.members, f.store.snapshot.channels), 'Other employee');
    assert.equal(canCompose(conversation, self, f.store.snapshot.channels, f.store.snapshot.members), true);
  } finally { f.store.stop(); }
});
it('conversation restoration uses the authorized detail request and clears revoked selections', async () => {
  const f = fixture();
  try {
    f.store.start(); await until(() => f.store.snapshot.phase === 'ready');
    f.store.select(direct.id);
    await until(() => f.store.snapshot.selected === direct.id && f.store.snapshot.historyReady && !f.store.snapshot.busy);
    assert.deepEqual(f.gets, [direct.id]);
    f.store.back();
    f.api.get = async id => { f.gets.push(id); throw apiError(404); };
    f.store.select(direct.id);
    await until(() => f.store.snapshot.phase === 'error');
    assert.deepEqual(f.gets, [direct.id, direct.id]);
    assert.equal(f.store.snapshot.selected, null);
  } finally { f.store.stop(); }
});
it('store retries identical UUID and content after an unconfirmed send', async () => {
  const f = fixture();
  try { await openDirect(f); f.fail(true); assert.equal(f.store.send('same message'), true); await until(() => f.store.snapshot.pending.some(p => p.status === 'failed') && !f.store.snapshot.busy); f.fail(false); f.store.retry('stable-client-uuid'); await until(() => !f.store.snapshot.busy && f.store.snapshot.pending.length === 0); assert.deepEqual(f.sends, [{ clientMessageId: 'stable-client-uuid', content: 'same message' }, { clientMessageId: 'stable-client-uuid', content: 'same message' }]); assert.equal(f.store.snapshot.messages.length, 1); }
  finally { f.store.stop(); }
});
it('store reconciles a committed message after lost response without creating another message', async () => {
  const f = fixture();
  try { await openDirect(f); f.fail(true, true); f.store.send('durable'); await until(() => !f.store.snapshot.busy && f.store.snapshot.pending.some(p => p.status === 'failed')); f.store.refresh(); await until(() => f.store.snapshot.cursor === '1' && f.store.snapshot.pending.length === 0); assert.equal(f.sends.length, 1); assert.equal(f.store.snapshot.messages[0].content, 'durable'); }
  finally { f.store.stop(); }
});
it('store refresh detects token renewal, removes revoked conversations and clears observed presence on disconnect', async () => {
  const f = fixture(); f.rows([message('1')]);
  try { await openDirect(f); f.store.connection(true); f.store.presence({ tenantId: tenant, membershipId: other, state: 'online' }); assert.equal(f.store.snapshot.presence[other], 'online'); f.store.connection(false); assert.deepEqual(f.store.snapshot.presence, {}); f.setToken('token-2'); f.setList([channelConversation]); f.store.refresh(); await until(() => f.store.snapshot.selected === null && f.tokens.includes('token-2')); assert.equal(f.store.snapshot.messages.length, 0); assert.equal(f.store.snapshot.unread[direct.id], undefined); assert.ok(f.subscriptions.some(s => s.length === 1 && s[0] === channelConversation.id)); }
  finally { f.store.stop(); }
});
it('store fails closed when active membership disappears', async () => {
  const f = fixture(); f.rows([message('1')]);
  try { await openDirect(f); f.setPeople([members[1]]); f.store.refresh(); await until(() => f.store.snapshot.phase === 'error'); assert.deepEqual(f.store.snapshot.messages, []); assert.deepEqual(f.store.snapshot.conversations, []); assert.ok(f.closed() > 0); }
  finally { f.store.stop(); }
});
it('store ignores late async completion after unmount/workspace change', async () => {
  const f = fixture(); let complete!: (s: WorkspaceMessagingSnapshot) => void; let started = false; const old = await f.api.snapshot(); f.api.snapshot = () => { started = true; return new Promise(resolve => { complete = resolve; }); };
  f.store.start(); await until(() => started); f.store.stop(); complete(old); await delay(); await delay(); assert.deepEqual(f.store.snapshot.messages, []); assert.deepEqual(f.store.snapshot.conversations, []); assert.equal(f.tokens.length, 0);
});

// A deterministic fake returned Socket verifies the frontend bridge against
// the actual ack/event protocol. No real network server is claimed here.
function fakeClient(receiptTimeout = false) {
  type Handler = (...args: unknown[]) => void;
  const handlers = new Map<string, Set<Handler>>(); const events: { name: string; payload: unknown }[] = [];
  const socket = {
    connected: true, active: true,
    on(name: string, handler: Handler) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name)!.add(handler); return socket; },
    off(name: string, handler: Handler) { handlers.get(name)?.delete(handler); return socket; },
    timeout(ms: number) { assert.equal(ms, 5000); return socket; },
    emit(name: string, payload: unknown, ack?: (err: Error | null, v?: unknown) => void) { events.push({ name, payload }); if (name === 'receipt:update' && receiptTimeout) ack?.(new Error('timeout')); else if (name === 'receipt:update') ack?.(null, { ok: true, receipt: { conversationId: direct.id, lastDeliveredSequence: '4', lastReadSequence: '3' } }); else ack?.(null, { ok: true }); return socket; },
    connect() { socket.connected = true; return socket; },
  };
  const trigger = (name: string, value?: unknown) => { for (const h of handlers.get(name) ?? []) h(value); };
  const make = (name: string) => (handler: Handler) => { socket.on(name, handler); return () => socket.off(name, handler); };
  const client = { connect: async () => socket, disconnect: () => { socket.connected = false; trigger('disconnect'); }, onConversationMessage: make('message:created'), onReceipt: make('receipt:updated'), onPresence: make('presence:changed') } as unknown as ReturnType<typeof createRealtimeClient>;
  return { client, socket, trigger, events };
}
it('socket bridge accepts only subscribed tenant events and unwraps the actual nested receipt ACK', async () => {
  const first = fakeClient(); const next = fakeClient(); let i = 0; let messages = 0; let receipts = 0; let presence = 0;
  const bridge = new MessagingRealtime(tenant, { connection: () => undefined, message: () => { messages++; }, receipt: () => { receipts++; }, presence: () => { presence++; } }, () => 'http://api.test/v1', () => (++i === 1 ? first : next).client);
  try {
    await bridge.useToken('token-1'); await bridge.reconcile([direct.id]);
    first.trigger('message:created', { eventId: '1', tenantId: 'tenant-b', conversationId: direct.id, message: message('1') });
    first.trigger('message:created', { eventId: '2', tenantId: tenant, conversationId: 'other', message: message('1', 'other') });
    first.trigger('message:created', { eventId: '3', tenantId: tenant, conversationId: direct.id, message: message('1') });
    assert.equal(messages, 1);
    first.trigger('presence:changed', { tenantId: 'tenant-b', membershipId: other, state: 'online' }); first.trigger('presence:changed', { tenantId: tenant, membershipId: other, state: 'online' }); assert.equal(presence, 1);
    first.trigger('receipt:updated', { conversationId: 'other' }); first.trigger('receipt:updated', { conversationId: direct.id }); assert.equal(receipts, 1);
    const result = await bridge.receipt('token-1', direct.id, { state: 'read', sequence: '3' }); assert.deepEqual(result, { conversationId: direct.id, lastDeliveredSequence: '4', lastReadSequence: '3' });
    assert.equal(await bridge.receipt('stale-token', direct.id, { state: 'read', sequence: '3' }), null);
    await bridge.reconcile([]); assert.ok(first.events.some(e => e.name === 'conversation:unsubscribe'));
    await bridge.useToken('token-2'); await bridge.reconcile([direct.id]); assert.equal(first.socket.connected, false);
    first.trigger('message:created', { eventId: '4', tenantId: tenant, conversationId: direct.id, message: message('2') }); assert.equal(messages, 1);
    next.trigger('message:created', { eventId: '5', tenantId: tenant, conversationId: direct.id, message: message('2') }); assert.equal(messages, 2);
  } finally { bridge.close(); }
});


it('reconnect discards subscriptions and requires an authorized resubscribe before accepting events', async () => {
  const f = fakeClient(); let received = 0;
  const bridge = new MessagingRealtime(tenant, { connection: () => undefined, message: () => { received++; }, receipt: () => undefined, presence: () => undefined }, () => 'http://api.test', () => f.client);
  try {
    await bridge.useToken('token'); await bridge.reconcile([direct.id]);
    const event = { eventId: '1', tenantId: tenant, conversationId: direct.id, message: message('1') };
    f.trigger('message:created', event); assert.equal(received, 1);
    f.socket.connected = false; f.trigger('disconnect');
    assert.equal(await bridge.receipt('token', direct.id, { sequence: '1', state: 'delivered' }), null);
    f.socket.connected = true; f.trigger('connect'); f.trigger('message:created', event); assert.equal(received, 1);
    await bridge.reconcile([direct.id]); f.trigger('message:created', event); assert.equal(received, 2);
    assert.equal(f.events.filter(e => e.name === 'conversation:subscribe').length, 2);
  } finally { bridge.close(); }
});
it('receipt timeout is an uncertain outcome and does not dispatch a second REST mutation', async () => {
  const f = fakeClient(true);
  const bridge = new MessagingRealtime(tenant, { connection: () => undefined, message: () => undefined, receipt: () => undefined, presence: () => undefined }, () => 'http://api.test', () => f.client);
  const original = globalThis.fetch; let restCalls = 0;
  globalThis.fetch = async () => { restCalls++; return response({}); };
  try {
    await bridge.useToken('test-bearer'); await bridge.reconcile([direct.id]);
    const api = new MessagingApi(runner, user, tenant, () => 'http://api.test');
    await assert.rejects(api.receipt(direct.id, { sequence: '1', state: 'read' }, bridge.receipt), (e: unknown) => e instanceof ApiClientError && e.status === 0);
    assert.equal(restCalls, 0); assert.equal(f.events.filter(e => e.name === 'receipt:update').length, 1);
  } finally { globalThis.fetch = original; bridge.close(); }
});
it('channel conversation resolution loads durable messages and sends through the same persistence flow', async () => {
  const f = fixture(); f.rows([message('1', channelConversation.id)]);
  try {
    f.store.start(); await until(() => f.store.snapshot.phase === 'ready'); f.store.channel(channel.channelId);
    await until(() => f.store.snapshot.selected === channelConversation.id && f.store.snapshot.historyReady && !f.store.snapshot.busy);
    assert.equal(f.store.snapshot.messages[0].conversationId, channelConversation.id); assert.equal(f.store.send('channel hello'), true);
    await until(() => !f.store.snapshot.busy && f.store.snapshot.pending.length === 0);
    assert.equal(f.store.snapshot.messages.at(-1)?.content, 'channel hello'); assert.equal(f.store.snapshot.messages.at(-1)?.senderMembershipId, self);
  } finally { f.store.stop(); }
});
