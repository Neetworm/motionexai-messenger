import { ApiClientError, type ChannelView, type ConversationView, type MemberProfile, type MessageView, type PresenceEvent, type ReceiptView } from '@motionexai/contracts';
import type { MessagingApi } from './api';
import type { MessagingRealtime } from './realtime';
import { advanceCursor, canCompose, compareSequence, conversationPeerId, mergeMessages, mergeReceipt, newPending, reconcilePending, type ObservedReceipt, type PendingMessage, type PresenceMap, type ReceiptMap } from './model';

type Api = Pick<MessagingApi, 'snapshot' | 'resolveDirect' | 'resolveChannel' | 'get' | 'history' | 'sync' | 'send' | 'receipt' | 'unread' | 'markAllRead'>;
type Realtime = Pick<MessagingRealtime, 'useToken' | 'reconcile' | 'reconnect' | 'receipt' | 'close'>;
export interface MessagingState {
  phase: 'loading' | 'ready' | 'error';
  connected: boolean;
  connectionNote: string;
  error: string;
  warning: string;
  stale: boolean;
  busy: boolean;
  syncing: boolean;
  conversations: readonly ConversationView[];
  members: readonly MemberProfile[];
  channels: readonly ChannelView[];
  unread: Readonly<Record<string, number>>;
  presence: PresenceMap;
  receipts: ReceiptMap;
  selected: string | null;
  messages: readonly MessageView[];
  pending: readonly PendingMessage[];
  historyReady: boolean;
  hasOlder: boolean;
  cursor: string;
  ownRead: string | null;
}
export const initialMessagingState = (): MessagingState => ({ phase: 'loading', connected: false, connectionNote: 'Connecting to realtime…', error: '', warning: '', stale: false, busy: false, syncing: false, conversations: [], members: [], channels: [], unread: {}, presence: {}, receipts: {}, selected: null, messages: [], pending: [], historyReady: false, hasOlder: false, cursor: '0', ownRead: null });
const emptyThread = { selected: null, messages: [], historyReady: false, hasOlder: false, cursor: '0', ownRead: null } as const;
const messageOf = (e: unknown) => e instanceof Error ? e.message : 'Messaging request failed.';
const denied = (e: unknown) => e instanceof ApiClientError && [401, 403, 404].includes(e.status);
const keep = <T>(record: Readonly<Record<string, T>>, ids: ReadonlySet<string>): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => ids.has(id)));

/** A single in-memory store per mounted, verified user/workspace/membership.
 * REST work is serialized locally and through the existing auth queue. Every
 * completion checks the lifetime before publishing; no cross-tenant storage. */
export class MessagingStore {
  private state = initialMessagingState();
  private controller = new AbortController();
  private tail: Promise<unknown> = Promise.resolve();
  private refreshQueued = false;
  private refreshAgain = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private eventTimer: ReturnType<typeof setTimeout> | undefined;
  private delivered: Record<string, string> = {};
  private observedRead: Record<string, string> = {};
  constructor(private readonly api: Api, private readonly realtime: Realtime, private readonly selfId: string, private readonly publish: (state: MessagingState) => void, private readonly uuid?: () => string, private readonly onSelectionChange?: (id: string | null) => void) {}
  get snapshot() { return this.state; }
  private get alive() { return !this.controller.signal.aborted; }
  private patch(patch: Partial<MessagingState>) { if (this.alive) { this.state = { ...this.state, ...patch }; this.publish(this.state); } }
  private queue(work: () => Promise<void>): Promise<void> {
    const task = this.tail.then(async () => { if (this.alive) await work(); });
    this.tail = task.catch(() => undefined);
    return task;
  }
  start() { if (!this.alive || this.timer) return; this.refresh(); this.timer = setInterval(() => this.refresh(), 12000); }
  stop() { this.controller.abort(); if (this.timer) clearInterval(this.timer); if (this.eventTimer) clearTimeout(this.eventTimer); this.realtime.close(); this.state = initialMessagingState(); this.delivered = {}; this.observedRead = {}; }
  connection = (connected: boolean, reason?: string) => {
    if (connected) this.delivered = {}; // reannounce persisted cursors after reconnect
    this.patch({ connected, connectionNote: connected ? 'Realtime connected · syncing' : reason ?? 'Realtime disconnected', ...(connected ? {} : { presence: {}, receipts: {} }) });
    if (connected) this.hint();
  };
  presence = (event: PresenceEvent) => {
    if (!this.state.connected || !this.state.members.some(m => m.membershipId === event.membershipId && m.status === 'active') || !['online', 'offline'].includes(event.state)) return;
    this.patch({ presence: { ...this.state.presence, [event.membershipId]: event.state } });
  };
  receipt = (event: ObservedReceipt) => {
    if (!this.state.connected || !this.state.conversations.some(c => c.id === event.conversationId) || !this.state.members.some(m => m.membershipId === event.membershipId && m.status === 'active')) return;
    try {
      const old = this.state.receipts[event.conversationId] ?? {};
      // Direct conversations with a verified counterpart must not show a receipt from anyone else.
      const conversation = this.state.conversations.find(c => c.id === event.conversationId);
      const peer = conversation && conversationPeerId(conversation, this.selfId, this.state.members);
      if (conversation?.kind === 'direct' && event.membershipId !== peer && event.membershipId !== this.selfId) return;
      this.patch({ receipts: { ...this.state.receipts, [event.conversationId]: { ...old, [event.membershipId]: mergeReceipt(old[event.membershipId], event) } } });
      if (event.membershipId === this.selfId) { this.applyOwnReceipt(event.conversationId, event); this.hint(); }
    } catch { /* ignore malformed receipt notifications */ }
  };
  /** Socket event is a hint, not a cursor. REST authorization + contiguous
   * sync precede rendering. Unselected rooms still trigger unread refresh. */
  hint = () => {
    if (!this.alive || this.eventTimer) return;
    this.eventTimer = setTimeout(() => { this.eventTimer = undefined; this.refresh(); }, 120);
  };
  refresh = () => {
    if (!this.alive) return;
    if (this.refreshQueued) { this.refreshAgain = true; return; }
    this.refreshQueued = true;
    void this.queue(async () => {
      try { await this.refreshNow(); }
      catch (e) { this.fail(e, true); }
      finally {
        this.refreshQueued = false;
        if (this.refreshAgain && this.alive) { this.refreshAgain = false; this.hint(); }
      }
    });
  };
  retryConnection = () => { this.realtime.close(); this.refresh(); };
  private fail(e: unknown, workspace = false) {
    if (!this.alive) return;
    if (denied(e) || workspace && !(e instanceof ApiClientError && (e.status === 0 || e.status >= 500))) {
      // Fail closed on membership mismatch/authorization denial. Clear even
      // previously visible private data and stop stale subscriptions.
      this.realtime.close(); this.delivered = {}; this.observedRead = {};
      this.onSelectionChange?.(null);
      this.patch({ ...initialMessagingState(), phase: 'error', error: messageOf(e), connectionNote: 'Workspace authorization must be refreshed.' });
    } else {
      this.patch({ error: messageOf(e), stale: true, phase: this.state.phase === 'loading' ? 'error' : this.state.phase });
    }
  }
  private async refreshNow() {
    const s = await this.api.snapshot(this.controller.signal);
    if (!this.alive) return;
    if (!s.members.some(m => m.membershipId === this.selfId && m.status === 'active')) throw new Error('Your workspace membership changed. Re-enter the workspace.');
    // O-03 discovery currently lists active channels only. Don't expose a
    // channel conversation whose metadata is no longer authorized by that list.
    const conversations = s.conversations.filter(c => c.kind === 'direct'
      ? c.participantMembershipIds.length === 2 && c.participantMembershipIds.includes(this.selfId)
      : c.kind === 'channel' && s.channels.some(ch => ch.channelId === c.channelId));
    const allowed = new Set(conversations.map(c => c.id));
    const activeMembers = new Set(s.members.filter(m => m.status === 'active').map(m => m.membershipId));
    const selected = this.state.selected;
    const lost = selected !== null && !allowed.has(selected);
    this.delivered = keep(this.delivered, allowed); this.observedRead = keep(this.observedRead, allowed);
    const receipts = Object.fromEntries(Object.entries(keep(this.state.receipts, allowed)).map(([id, members]) => [id, keep(members, activeMembers)]));
    this.patch({ phase: 'ready', stale: false, error: lost ? 'Conversation is no longer available.' : '', warning: s.warning, conversations, members: s.members, channels: s.channels, unread: Object.fromEntries(s.unread.filter(u => allowed.has(u.conversationId) && Number.isSafeInteger(u.count) && u.count >= 0).map(u => [u.conversationId, u.count])), presence: keep(this.state.presence, activeMembers), receipts, pending: this.state.pending.filter(p => allowed.has(p.conversationId)), ...(lost ? emptyThread : {}) });
    if (lost) this.onSelectionChange?.(null);
    // Token comes from the current serialized provider request, never localStorage.
    // On renewal, close the old socket and re-handshake with the new token.
    try { await this.realtime.useToken(s.token); if (!this.alive) return; this.realtime.reconnect(); await this.realtime.reconcile([...allowed]); }
    catch { this.connection(false, 'Realtime unavailable; using REST catch-up.'); }
    if (!this.alive) return;
    if (this.state.selected) {
      if (!this.state.historyReady) await this.loadLatest(this.state.selected);
      else await this.catchUp(this.state.selected);
    }
    if (this.state.connected) this.patch({ connectionNote: 'Realtime connected · REST history verified' });
  }
  private action(work: () => Promise<void>) {
    if (!this.alive || this.state.busy) return;
    this.patch({ busy: true, error: '' });
    void this.queue(async () => {
      try { await work(); }
      catch (e) { this.fail(e); }
      finally { this.patch({ busy: false }); }
    });
  }
  select = (id: string) => this.action(async () => {
    if (!this.state.conversations.some(c => c.id === id)) { this.onSelectionChange?.(null); throw new Error('Conversation is no longer available.'); }
    const result = await this.api.get(id, this.controller.signal);
    if (result.id !== id) throw new Error('Unexpected conversation response.');
    if (result.kind === 'direct' && (!result.participantMembershipIds.includes(this.selfId) || !this.state.conversations.find(c => c.id === id)?.participantMembershipIds.includes(this.selfId))) throw new Error('Conversation is no longer available.');
    await this.open(result);
  });
  /** Search-result navigation performs a fresh detail authorization instead of
   * trusting the most recent conversation-list snapshot. */
  openAuthorized = (id: string) => this.action(async () => {
    const result = await this.api.get(id, this.controller.signal);
    if (result.id !== id) throw new Error('Unexpected conversation response.');
    await this.open(result);
  });
  direct = (membershipId: string) => this.action(async () => {
    if (membershipId === this.selfId || !this.state.members.some(m => m.membershipId === membershipId && m.status === 'active')) throw new Error('Select an active employee.');
    const c = await this.api.resolveDirect(membershipId, this.controller.signal);
    if (!this.alive) return;
    if (c.kind !== 'direct' || c.channelId !== null || c.participantMembershipIds.length !== 2 || !c.participantMembershipIds.includes(this.selfId) || !c.participantMembershipIds.includes(membershipId)) throw new Error('Unexpected direct conversation response.');
    await this.open(c);
  });
  channel = (channelId: string) => this.action(async () => {
    if (!this.state.channels.some(ch => ch.channelId === channelId)) throw new Error('Channel is not available.');
    const c = await this.api.resolveChannel(channelId, this.controller.signal);
    if (c.kind !== 'channel' || c.channelId !== channelId) throw new Error('Unexpected channel conversation response.');
    await this.open(c);
  });
  private async open(c: ConversationView) {
    if (!this.alive) return;
    const list = [c, ...this.state.conversations.filter(x => x.id !== c.id)];
    this.patch({ conversations: list, ...emptyThread, selected: c.id, ownRead: this.observedRead[c.id] ?? null });
    this.onSelectionChange?.(c.id);
    await this.realtime.reconcile(list.map(x => x.id));
    if (!this.alive) return;
    await this.loadLatest(c.id);
    this.hint();
  }
  back = () => { if (!this.state.busy) { this.patch(emptyThread); this.onSelectionChange?.(null); } };
  private merge(id: string, items: readonly MessageView[]) {
    if (!this.alive || this.state.selected !== id) return;
    const messages = mergeMessages(id, this.state.messages, items);
    this.patch({ messages, pending: reconcilePending(this.state.pending, messages, this.selfId) });
  }
  private async loadLatest(id: string) {
    const items = mergeMessages(id, await this.api.history(id, undefined, this.controller.signal));
    if (!this.alive || this.state.selected !== id) return;
    for (let i = 1; i < items.length; i++) if (BigInt(items[i].sequence) !== BigInt(items[i-1].sequence) + 1n) throw new Error('Message history contains a sequence gap.');
    this.merge(id, items);
    this.patch({ historyReady: true, cursor: items.at(-1)?.sequence ?? '0', hasOlder: items.length > 0 && BigInt(items[0].sequence) > 1n });
    await this.catchUp(id);
  }
  private async catchUp(id: string) {
    if (!this.alive || this.state.selected !== id || !this.state.historyReady) return;
    this.patch({ syncing: true });
    try {
      // Bound each pass. Continue from the confirmed cursor, not the high-water.
      for (let i = 0; i < 10; i++) {
        const page = await this.api.sync(id, this.state.cursor, this.controller.signal);
        if (!this.alive || this.state.selected !== id) return;
        const next = advanceCursor(id, this.state.cursor, page.items, page.highWaterSequence);
        this.merge(id, page.items); this.patch({ cursor: next.cursor });
        if (next.caughtUp) break;
        if (i === 9) this.hint();
      }
      if (this.alive && this.state.selected === id && compareSequence(this.state.cursor, this.delivered[id] ?? '0') > 0) {
        // Acknowledge only messages actually fetched, not an advertised high-water.
        try { const r = await this.api.receipt(id, { sequence: this.state.cursor, state: 'delivered' }, this.realtime.receipt, this.controller.signal); this.applyOwnReceipt(id, r); }
        catch (e) { if (denied(e)) throw e; this.patch({ error: `Delivery acknowledgement unavailable: ${messageOf(e)}` }); }
      }
    } finally { this.patch({ syncing: false }); }
  }
  older = () => this.action(async () => {
    const id = this.state.selected; const before = this.state.messages[0]?.sequence;
    if (!id || !before || !this.state.hasOlder) return;
    const items = mergeMessages(id, await this.api.history(id, before, this.controller.signal));
    if (!this.alive || this.state.selected !== id) return;
    if (!items.length || BigInt(items.at(-1)!.sequence) + 1n !== BigInt(before) || items.some((m, i) => i > 0 && BigInt(m.sequence) !== BigInt(items[i - 1].sequence) + 1n)) throw new Error('Older message history contains a sequence gap.');
    this.merge(id, items);
    this.patch({ hasOlder: items.length > 0 && compareSequence(items[0].sequence, '1') > 0 });
  });
  send = (content: string, attachmentId?: string): boolean => {
    const id = this.state.selected;
    const c = this.state.conversations.find(x => x.id === id);
    if (!this.alive || this.state.busy || !id || !c || !this.state.historyReady || this.state.stale || !canCompose(c, this.selfId, this.state.channels, this.state.members)) return false;
    try {
      const p = newPending(id, content, this.uuid, attachmentId);
      this.patch({ pending: [...this.state.pending, p] });
      this.action(() => this.dispatch(p)); return true;
    } catch (e) { this.patch({ error: messageOf(e) }); return false; }
  };
  retry = (clientMessageId: string) => {
    const p = this.state.pending.find(x => x.clientMessageId === clientMessageId && x.conversationId === this.state.selected && x.status === 'failed');
    const c = this.state.conversations.find(x => x.id === p?.conversationId);
    if (!p || !c || this.state.stale || !canCompose(c, this.selfId, this.state.channels, this.state.members)) return;
    this.action(() => this.dispatch(p));
  };
  private async dispatch(p: PendingMessage) {
    if (!this.alive || !this.state.pending.some(x => x.clientMessageId === p.clientMessageId)) return;
    if (this.state.selected !== p.conversationId || !this.state.conversations.some(c => c.id === p.conversationId && canCompose(c, this.selfId, this.state.channels, this.state.members))) {
      this.patch({ pending: this.state.pending.map(x => x.clientMessageId === p.clientMessageId ? { ...x, status: 'failed', error: 'Conversation posting permission changed.' } : x) }); return;
    }
    this.patch({ pending: this.state.pending.map(x => x.clientMessageId === p.clientMessageId ? { ...x, status: 'sending', error: undefined } : x) });
    try {
      const m = await this.api.send(p.conversationId, { clientMessageId: p.clientMessageId, content: p.content, ...(p.attachmentId ? { attachmentId: p.attachmentId } : {}) }, this.controller.signal);
      if (!this.alive) return;
      if (m.conversationId !== p.conversationId || m.senderMembershipId !== this.selfId || m.clientMessageId !== p.clientMessageId || m.content !== p.content || (m.attachment?.id ?? null) !== (p.attachmentId ?? null)) throw new Error('Unexpected send acknowledgement.');
      this.merge(p.conversationId, [m]); // durable ACK, but do not advance sync cursor
      this.hint();
    } catch (e) {
      if (denied(e)) { this.fail(e); return; }
      this.patch({ pending: this.state.pending.map(x => x.clientMessageId === p.clientMessageId ? { ...x, status: 'failed', error: messageOf(e) } : x) });
      this.hint(); // resolve commit-before-response-loss from persisted history
    }
  }
  markRead = () => {
    const id = this.state.selected; const seq = this.state.cursor;
    if (!id || seq === '0' || !this.state.historyReady || this.state.stale) return;
    // Explicit user action on the rendered thread; never auto-read hidden tabs
    // or other conversations. Capture the cursor at the time of the click.
    this.action(async () => {
      if (this.state.selected !== id) return;
      const receipt = await this.api.receipt(id, { state: 'read', sequence: seq }, this.realtime.receipt, this.controller.signal);
      this.applyOwnReceipt(id, receipt);
      const counts = await this.api.unread(this.controller.signal);
      if (!this.alive) return;
      const ids = new Set(this.state.conversations.map(c => c.id));
      this.patch({ unread: Object.fromEntries(counts.filter(u => ids.has(u.conversationId) && Number.isSafeInteger(u.count) && u.count >= 0).map(u => [u.conversationId, u.count])) });
    });
  };
  markAllRead = () => {
    if (!this.alive || this.state.busy || this.state.stale || this.state.phase !== 'ready') return;
    this.action(async () => {
      const allowed = new Set(this.state.conversations.filter(c => c.kind === 'direct' || c.kind === 'channel').map(c => c.id));
      const result = await this.api.markAllRead(this.controller.signal);
      if (!this.alive) return;
      for (const cursor of result.cursors) {
        if (!/^\d+$/.test(cursor.lastReadSequence)) throw new Error('Unexpected mark-all-read response.');
        if (!allowed.has(cursor.conversationId)) continue;
        const previous = this.observedRead[cursor.conversationId] ?? '0';
        if (compareSequence(cursor.lastReadSequence, previous) > 0) this.observedRead[cursor.conversationId] = cursor.lastReadSequence;
      }
      if (this.state.selected) this.patch({ ownRead: this.observedRead[this.state.selected] ?? this.state.ownRead });
      const counts = await this.api.unread(this.controller.signal);
      if (!this.alive) return;
      this.patch({ unread: Object.fromEntries(counts.filter(u => allowed.has(u.conversationId) && Number.isSafeInteger(u.count) && u.count >= 0).map(u => [u.conversationId, u.count])) });
    });
  };
  private applyOwnReceipt(id: string, r: ReceiptView) {
    if (!this.alive) return;
    if (r.conversationId !== id || compareSequence(r.lastReadSequence, r.lastDeliveredSequence) > 0) throw new Error('Unexpected receipt response.');
    const delivered = this.delivered[id] ?? '0';
    const read = this.observedRead[id] ?? '0';
    this.delivered[id] = compareSequence(r.lastDeliveredSequence, delivered) >= 0 ? r.lastDeliveredSequence : delivered;
    this.observedRead[id] = compareSequence(r.lastReadSequence, read) >= 0 ? r.lastReadSequence : read;
    if (this.state.selected === id) this.patch({ ownRead: this.observedRead[id] });
  }
}
