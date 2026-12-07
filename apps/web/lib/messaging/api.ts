import { ApiClient } from '@motionexai/api-client';
import { ApiClientError } from '@motionexai/contracts';
import { CHANNEL_PATHS } from '@motionexai/contracts';
import type { ArchiveChannelResponse, ChannelListResponse, ConversationView, MemberListResponse, MessageSyncResponse, MessageView, ReceiptRequest, ReceiptView, UnreadCount, DirectConversationRequest, SendMessageRequest } from '@motionexai/contracts';
import type { SessionRequestRunner } from '../workspace-api';
import { getApiBaseUrl } from '../env';
import { PAGE_SIZE, SYNC_SIZE } from './model';

const path = (id: string) => `/messaging/conversations/${encodeURIComponent(id)}`;
export interface WorkspaceMessagingSnapshot {
  token: string; // internal only, not React state or logs
  conversations: readonly ConversationView[];
  members: MemberListResponse;
  channels: ChannelListResponse;
  unread: readonly UnreadCount[];
  warning: string;
}
export type SocketReceipt = (token: string, conversationId: string, receipt: ReceiptRequest) => Promise<ReceiptView | null>;

/** Uses F-01's existing serialized session runner. The abort signal cancels
 * queued work, never releases the queue while a dispatched mutation is live. */
export class MessagingApi {
  constructor(private readonly run: SessionRequestRunner, private readonly userId: string, private readonly tenantId: string, private readonly baseUrl: () => string = getApiBaseUrl) {}
  private withClient<T>(task: (client: ApiClient, token: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.run({ userId: this.userId, tenantId: this.tenantId }, token => task(new ApiClient({ baseUrl: this.baseUrl(), getToken: () => token, timeoutMs: 20000 }), token), signal);
  }
  async snapshot(signal?: AbortSignal): Promise<WorkspaceMessagingSnapshot> {
    return this.withClient(async (client, token) => {
      // Wait for ALL dispatched requests before releasing the provider queue.
      const [conversations, members, channels, unread] = await Promise.allSettled([
        client.listConversations(), client.request<MemberListResponse>('/members'), client.request<ChannelListResponse>('/channels'), client.getUnreadCounts(),
      ]);
      if (members.status === 'rejected') throw members.reason;
      if (channels.status === 'rejected') throw channels.reason;
      const rows = [...members.value.data, ...channels.value.data];
      if (rows.some(x => x.tenantId !== this.tenantId) || !members.value.data.some(x => x.userId === this.userId && x.status === 'active')) throw new Error('Workspace membership could not be verified.');
      if (unread.status === 'rejected' && unread.reason instanceof ApiClientError && [401, 403].includes(unread.reason.status)) throw unread.reason;
      if (conversations.status === 'rejected') throw conversations.reason;
      const warning = unread.status === 'rejected' ? 'Unread counts unavailable; no counts are assumed.' : '';
      return { token, conversations: conversations.value.data, members: members.value.data, channels: channels.value.data, unread: unread.status === 'fulfilled' ? unread.value.data : [], warning };
    }, signal);
  }
  resolveDirect(membershipId: string, signal?: AbortSignal) {
    const body: DirectConversationRequest = { membershipId };
    return this.withClient(async c => (await c.request<ConversationView>('/messaging/direct', { method: 'POST', body })).data, signal);
  }
  resolveChannel(channelId: string, signal?: AbortSignal) {
    return this.withClient(async c => (await c.request<ConversationView>(`/messaging/channels/${encodeURIComponent(channelId)}/conversation`, { method: 'POST' })).data, signal);
  }
  get(id: string, signal?: AbortSignal) { return this.withClient(async c => (await c.getConversation(id)).data, signal); }
  // The actual controller returns MessageView[], NOT the unused MessagePage DTO.
  history(id: string, before?: string, signal?: AbortSignal): Promise<MessageView[]> {
    return this.withClient(async c => (await c.getMessages(id, before, PAGE_SIZE)).data, signal);
  }
  sync(id: string, after: string, signal?: AbortSignal): Promise<MessageSyncResponse> {
    return this.withClient(async c => (await c.request<MessageSyncResponse>(`${path(id)}/sync?${new URLSearchParams({ after, limit: String(SYNC_SIZE) })}`)).data, signal);
  }
  send(id: string, body: SendMessageRequest, signal?: AbortSignal) { return this.withClient(async c => (await c.sendMessage(id, body)).data, signal); }
  unread(signal?: AbortSignal) { return this.withClient(async c => (await c.getUnreadCounts()).data, signal); }
  markAllRead(signal?: AbortSignal) { return this.withClient(async c => (await c.request<{ cursors: { conversationId: string; lastReadSequence: string }[] }>('/messaging/mark-all-read', { method: 'POST' })).data, signal); }
  archiveChannel(channelId: string, signal?: AbortSignal) { return this.withClient(async c => (await c.request<ArchiveChannelResponse>(CHANNEL_PATHS.archive(channelId), { method: 'POST' })).data, signal); }
  receipt(id: string, body: ReceiptRequest, socketReceipt: SocketReceipt, signal?: AbortSignal): Promise<ReceiptView> {
    return this.withClient(async (c, token) => {
      const result = await socketReceipt(token, id, body);
      // Only fall back when no socket request was dispatched. Never retry a
      // timed-out socket mutation through REST or silently normalize a denial.
      return result ?? (await c.updateReceipt(id, body)).data;
    }, signal);
  }
}
