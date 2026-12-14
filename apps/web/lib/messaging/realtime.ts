import { createRealtimeClient } from '@motionexai/realtime-client';
import { ApiClientError, type ConversationEvent, type PresenceEvent, type ReceiptRequest, type ReceiptView } from '@motionexai/contracts';
import type { ObservedReceipt } from './model';
import { getApiBaseUrl } from '../env';

type Client = ReturnType<typeof createRealtimeClient>;
type Socket = Awaited<ReturnType<Client['connect']>>;
interface RealtimeHandlers {
  connection: (connected: boolean, reason?: string) => void;
  message: (event: ConversationEvent) => void;
  receipt: (event: ObservedReceipt) => void;
  presence: (event: PresenceEvent) => void;
}
interface Ack { ok?: boolean; error?: string; receipt?: ReceiptView; }

/** Socket.IO is a notification transport. Durable sends and synchronization
 * use REST. Use the actual returned socket for bounded acknowledgements,
 * unsubscribe and the nested receipt response (shared wrapper mismatch). */
export class MessagingRealtime {
  private client: Client | null = null;
  private socket: Socket | null = null;
  private token: string | null = null;
  private generation = 0;
  private connectionEpoch = 0;
  private subscribed = new Set<string>();
  private cleanup: (() => void)[] = [];
  constructor(private readonly tenantId: string, private readonly handlers: RealtimeHandlers, private readonly baseUrl: () => string = getApiBaseUrl, private readonly createClient: typeof createRealtimeClient = createRealtimeClient) {}
  get connected() { return !!this.socket?.connected; }
  async useToken(token: string): Promise<void> {
    if (this.token === token && this.client) return;
    this.close();
    const generation = this.generation;
    this.token = token;
    const client = this.createClient({ url: new URL(this.baseUrl()).origin, getToken: () => this.generation === generation ? token : null });
    this.client = client;
    const live = () => this.generation === generation && this.client === client;
    this.cleanup.push(client.onConversationMessage(event => {
      // Actual gateway does not send the contract's `type` discriminator.
      if (live() && event && event.tenantId === this.tenantId && this.subscribed.has(event.conversationId) && event.message?.conversationId === event.conversationId) this.handlers.message(event);
    }), client.onReceipt(event => {
      // O-04 receipt events have no tenantId; restrict to the active socket
      // generation and server-acknowledged conversation subscription.
      if (live() && event && this.subscribed.has(event.conversationId)) this.handlers.receipt(event);
    }), client.onPresence(event => {
      if (live() && event && event.tenantId === this.tenantId) this.handlers.presence(event);
    }));
    try {
      const socket = await client.connect();
      if (!live()) { client.disconnect(); return; }
      this.socket = socket;
      const onConnect = () => { if (live()) { this.connectionEpoch++; this.subscribed.clear(); this.handlers.connection(true); } };
      const onDisconnect = () => { if (live()) { this.connectionEpoch++; this.subscribed.clear(); this.handlers.connection(false, 'Realtime disconnected; REST synchronization remains available.'); } };
      const onError = () => { if (live()) { this.connectionEpoch++; this.subscribed.clear(); this.handlers.connection(false, 'Realtime connection unavailable.'); } };
      socket.on('connect', onConnect); socket.on('disconnect', onDisconnect); socket.on('connect_error', onError);
      this.cleanup.push(() => { socket.off('connect', onConnect); socket.off('disconnect', onDisconnect); socket.off('connect_error', onError); });
      if (socket.connected) onConnect();
    } catch (error) { if (live()) this.close(); throw error; }
  }
  reconnect() { if (this.socket && !this.socket.connected && !this.socket.active) this.socket.connect(); }
  async reconcile(ids: readonly string[]): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected) return;
    const generation = this.generation;
    const epoch = this.connectionEpoch;
    const wanted = new Set(ids);
    for (const id of this.subscribed) if (!wanted.has(id)) { this.subscribed.delete(id); socket.emit('conversation:unsubscribe', { conversationId: id }); }
    await Promise.all(ids.filter(id => !this.subscribed.has(id)).map(async id => {
      try {
        const ack = await this.ack(socket, 'conversation:subscribe', { conversationId: id });
        if (ack.ok && this.generation === generation && this.connectionEpoch === epoch && socket.connected && socket === this.socket) this.subscribed.add(id);
      } catch { /* REST still works. Retry on next authorized refresh. */ }
    }));
  }
  receipt = async (token: string, conversationId: string, receipt: ReceiptRequest): Promise<ReceiptView | null> => {
    const socket = this.socket;
    if (!socket?.connected || token !== this.token || !this.subscribed.has(conversationId)) return null;
    const ack = await this.ack(socket, 'receipt:update', { conversationId, ...receipt });
    if (!ack.ok || !ack.receipt || ack.receipt.conversationId !== conversationId) throw new Error('Receipt was rejected or returned an unexpected response.');
    return ack.receipt;
  };
  private ack(socket: Socket, event: string, body: unknown): Promise<Ack> {
    return new Promise((resolve, reject) => {
      socket.timeout(5000).emit(event, body, (err: Error | null, response?: Ack) => {
        if (err || !response) reject(new ApiClientError({ code: 'INTERNAL_ERROR', status: 0, requestId: 'unknown', message: 'Realtime acknowledgement unavailable. Outcome may be unknown.' }));
        else resolve(response);
      });
    });
  }
  close() {
    this.generation += 1;
    this.connectionEpoch += 1;
    this.subscribed.clear();
    for (const cleanup of this.cleanup.splice(0)) cleanup();
    this.client?.disconnect();
    this.client = null; this.socket = null; this.token = null;
    this.handlers.connection(false);
  }
}
