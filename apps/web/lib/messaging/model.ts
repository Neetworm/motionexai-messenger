import type { ConversationView, MessageView, MemberProfile, ReceiptView, PresenceEvent, ChannelView } from '@motionexai/contracts';

export const PAGE_SIZE = 50;
export const SYNC_SIZE = 100;
export const sequence = (value: string): bigint => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error('Invalid server sequence.');
  return BigInt(value);
};
export const compareSequence = (a: string, b: string) => sequence(a) < sequence(b) ? -1 : sequence(a) > sequence(b) ? 1 : 0;
export const maxSequence = (a: string, b: string) => compareSequence(a, b) >= 0 ? a : b;

/** Deduplicate effect-driven resource restoration while allowing a changed
 * browser-history selection to issue a fresh authorized GET. */
export function decideSelectionRestoration(previous: string, target: string): { requested: string; restore: boolean } {
  if (!target) return { requested: '', restore: false };
  if (previous === target) return { requested: previous, restore: false };
  return { requested: target, restore: true };
}

/** No Number conversion: PostgreSQL BIGINT cursors can exceed MAX_SAFE_INTEGER. */
export function mergeMessages(conversationId: string, ...pages: readonly (readonly MessageView[])[]): MessageView[] {
  const ids = new Map<string, MessageView>();
  const sequences = new Map<string, string>();
  for (const page of pages) for (const m of page) {
    if (m.conversationId !== conversationId || sequence(m.sequence) <= 0n) throw new Error('Unexpected message response.');
    const seq = sequence(m.sequence).toString();
    const previous = ids.get(m.id);
    if (previous && (previous.sequence !== m.sequence || previous.senderMembershipId !== m.senderMembershipId || previous.clientMessageId !== m.clientMessageId || previous.content !== m.content || (previous.attachment?.id ?? null) !== (m.attachment?.id ?? null))) throw new Error('Conflicting message identity.');
    if (sequences.has(seq) && sequences.get(seq) !== m.id) throw new Error('Conflicting message sequence.');
    sequences.set(seq, m.id); ids.set(m.id, m);
  }
  return [...ids.values()].sort((a, b) => compareSequence(a.sequence, b.sequence));
}

/** Sync cursor advances only across REST-confirmed contiguous rows, never via
 * socket events, send ACKs, or high-water alone. */
export function advanceCursor(conversationId: string, cursor: string, items: readonly MessageView[], highWater: string): { cursor: string; caughtUp: boolean } {
  let next = sequence(cursor);
  const high = sequence(highWater);
  if (high < next) throw new Error('Server sequence moved backwards.');
  for (const m of mergeMessages(conversationId, items)) {
    const current = sequence(m.sequence);
    if (current <= next) continue;
    if (current !== next + 1n || current > high) throw new Error('Message synchronization gap. Retry synchronization.');
    next = current;
  }
  if (next < high && next === sequence(cursor)) throw new Error('Message synchronization made no progress.');
  return { cursor: next.toString(), caughtUp: next >= high };
}

export interface PendingMessage { readonly conversationId: string; readonly clientMessageId: string; readonly content: string; readonly attachmentId?: string; readonly status: 'sending' | 'failed'; readonly error?: string; }
export function reconcilePending(pending: readonly PendingMessage[], messages: readonly MessageView[], selfId: string): PendingMessage[] {
  return pending.filter(p => !messages.some(m => m.conversationId === p.conversationId && m.senderMembershipId === selfId && m.clientMessageId === p.clientMessageId && m.content === p.content && (m.attachment?.id ?? null) === (p.attachmentId ?? null)));
}
export function newPending(conversationId: string, content: string, uuid: () => string = () => crypto.randomUUID(), attachmentId?: string): PendingMessage {
  const trimmed = content.trim();
  if (!trimmed || trimmed.length > 10000) throw new Error('Enter 1 to 10,000 characters.');
  return { conversationId, clientMessageId: uuid(), content: trimmed, ...(attachmentId ? { attachmentId } : {}), status: 'sending' };
}
export type ObservedReceipt = ReceiptView & { readonly membershipId: string; readonly state: 'delivered' | 'read' };
export type ReceiptMap = Readonly<Record<string, Readonly<Record<string, ObservedReceipt>>>>;
export type PresenceMap = Readonly<Record<string, PresenceEvent['state']>>;
export function mergeReceipt(previous: ObservedReceipt | undefined, event: ObservedReceipt): ObservedReceipt {
  if (event.state !== 'delivered' && event.state !== 'read' || compareSequence(event.lastReadSequence, event.lastDeliveredSequence) > 0) throw new Error('Invalid receipt event.');
  return { ...event, lastReadSequence: maxSequence(previous?.lastReadSequence ?? '0', event.lastReadSequence), lastDeliveredSequence: maxSequence(previous?.lastDeliveredSequence ?? '0', event.lastDeliveredSequence) };
}
/** Counts refer only to actual observed recipient cursors, not all recipients. */
export function receiptLabel(message: MessageView, receipts: ReceiptMap, selfId: string, direct: boolean, peerId?: string): string {
  const others = Object.values(receipts[message.conversationId] ?? {}).filter(r => r.membershipId !== selfId && (!direct || r.membershipId === peerId));
  const read = others.filter(r => compareSequence(r.lastReadSequence, message.sequence) >= 0).length;
  const delivered = others.filter(r => compareSequence(r.lastDeliveredSequence, message.sequence) >= 0).length;
  if (read) return direct ? 'Read' : `Read by ${read} (observed)`;
  if (delivered) return direct ? 'Delivered' : `Delivered to ${delivered} (observed)`;
  return 'Sent · stored';
}
export function conversationPeerId(c: ConversationView, selfId: string, members: readonly MemberProfile[]): string | null {
  if (c.kind !== 'direct' || c.participantMembershipIds.length !== 2) return null;
  const [first, second] = c.participantMembershipIds;
  if (!first || !second || first === second) return null;
  const peerId = first === selfId ? second : second === selfId ? first : null;
  return peerId && members.some(m => m.membershipId === peerId && m.status === 'active') ? peerId : null;
}

export function conversationTitle(c: ConversationView, selfId: string, members: readonly MemberProfile[], channels: readonly ChannelView[]): string {
  if (c.kind === 'channel') return channels.find(x => x.channelId === c.channelId)?.name ?? 'Authorized channel';
  const peerId = conversationPeerId(c, selfId, members);
  const peer = peerId ? members.find(x => x.membershipId === peerId) : undefined;
  return peer?.displayName ?? 'Unavailable participant';
}
export function canCompose(c: ConversationView, selfId: string, channels: readonly ChannelView[], members: readonly MemberProfile[]): boolean {
  if (c.kind === 'direct') return conversationPeerId(c, selfId, members) !== null;
  const ch = channels.find(x => x.channelId === c.channelId);
  return !!ch && ch.status === 'active' && (ch.isDefault || ch.isJoined);
}
