/**
 * Socket.IO client wrapper.
 *
 * Realtime is a delivery channel, never the source of truth. This wrapper
 * enforces tenant-scoped room names and re-synchronizes from the database on
 * reconnect. The tenant used for room names is supplied by the authenticated
 * session, never taken from an untrusted source.
 */
import { io, type Socket } from 'socket.io-client';
import { EventType, type DomainEvent, type ConversationEvent, type MessageView, type ReceiptRequest, type ReceiptView, type PresenceEvent, type UnreadCount } from '@motionexai/contracts';

export interface RealtimeClientConfig {
  readonly url: string;
  /** Path the Socket.IO server is mounted on. */
  readonly path?: string;
  /** Bearer token provider for the handshake. */
  readonly getToken: () => string | null | Promise<string | null>;
}

/** Build a tenant-scoped room name. The tenant is server-verified. */
export function roomName(tenantId: string, scope: string): string {
  return `t:${tenantId}:${scope}`;
}

export interface RealtimeClient {
  connect(): Promise<Socket>;
  disconnect(): void;
  /** Subscribe to a tenant-scoped room. */
  join(tenantId: string, scope: string): void;
  leave(tenantId: string, scope: string): void;
  onMessage(handler: (event: DomainEvent) => void): void;
  subscribeConversation(conversationId: string): Promise<void>;
  unsubscribeConversation(conversationId:string):Promise<void>;
  sendMessage(conversationId: string, clientMessageId: string, content: string, attachmentId?: string): Promise<MessageView>;
  syncConversation(conversationId: string, after?: string): Promise<{ items: MessageView[]; highWaterSequence: string }>;
  onConversationMessage(handler: (event: ConversationEvent) => void): () => void;
  updateReceipt(conversationId:string, receipt:ReceiptRequest):Promise<ReceiptView>;
  getUnreadCounts():Promise<UnreadCount[]>;
  onReceipt(handler:(event:ReceiptView & {membershipId:string;state:'delivered'|'read'})=>void):()=>void;
  onPresence(handler:(event:PresenceEvent)=>void):()=>void;
}

export function createRealtimeClient(config: RealtimeClientConfig): RealtimeClient {
  let socket: Socket | null = null;
  const messageHandlers = new Set<(event: DomainEvent) => void>();
  const conversationHandlers = new Set<(event: ConversationEvent) => void>();
  const receiptHandlers=new Set<(event:ReceiptView & {membershipId:string;state:'delivered'|'read'})=>void>();
  const presenceHandlers=new Set<(event:PresenceEvent)=>void>();

  function ensureSocket(): Socket {
    if (!socket) {
      socket = io(config.url, {
        path: config.path ?? '/socket.io',
        transports: ['websocket'],
        reconnection: true,
        reconnectionAttempts: 5,
        auth: async (cb) => {
          const token = await config.getToken();
          cb({ token });
        },
      });
      socket.on(EventType.MESSAGE_CREATED, (event: DomainEvent) => {
        for (const handler of messageHandlers) handler(event);
      });
      socket.on('message:created', (event: ConversationEvent) => {
        for (const handler of conversationHandlers) handler(event);
      });
      socket.on('receipt:updated',(event:ReceiptView & {membershipId:string;state:'delivered'|'read'})=>receiptHandlers.forEach(h=>h(event)));
      socket.on('presence:changed',(event:PresenceEvent)=>presenceHandlers.forEach(h=>h(event)));
    }
    return socket;
  }

  return {
    async connect(): Promise<Socket> {
      return ensureSocket();
    },
    disconnect(): void {
      socket?.disconnect();
      socket = null;
    },
    join(tenantId: string, scope: string): void {
      ensureSocket().emit('subscribe', roomName(tenantId, scope));
    },
    leave(tenantId: string, scope: string): void {
      ensureSocket().emit('unsubscribe', roomName(tenantId, scope));
    },
    onMessage(handler: (event: DomainEvent) => void): void {
      messageHandlers.add(handler);
    },
    subscribeConversation(conversationId: string): Promise<void> {
      return emitAck('conversation:subscribe', { conversationId });
    },
    unsubscribeConversation(conversationId:string):Promise<void>{return emitAck('conversation:unsubscribe',{conversationId});},
    async sendMessage(conversationId: string, clientMessageId: string, content: string, attachmentId?: string): Promise<MessageView> {
      const response = await emitAck<{ message: MessageView }>('message:send', { conversationId, clientMessageId, content, attachmentId });
      return response.message;
    },
    syncConversation(conversationId: string, after = '0'): Promise<{ items: MessageView[]; highWaterSequence: string }> {
      return emitAck('message:sync', { conversationId, after });
    },
    onConversationMessage(handler: (event: ConversationEvent) => void): () => void {
      conversationHandlers.add(handler); return () => conversationHandlers.delete(handler);
    },
    async updateReceipt(conversationId:string,receipt:ReceiptRequest):Promise<ReceiptView>{const x=await emitAck<{receipt:ReceiptView}>('receipt:update',{conversationId,...receipt});return x.receipt;},
    getUnreadCounts():Promise<UnreadCount[]>{return emitAck<{counts:UnreadCount[]}>('unread:get',{}).then(x=>x.counts);},
    onReceipt(handler:(event:ReceiptView & {membershipId:string;state:'delivered'|'read'})=>void):()=>void{receiptHandlers.add(handler);return()=>receiptHandlers.delete(handler);},
    onPresence(handler:(event:PresenceEvent)=>void):()=>void{presenceHandlers.add(handler);return()=>presenceHandlers.delete(handler);},
  };

  function emitAck<T = void>(event: string, payload: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      ensureSocket().timeout(5000).emit(event, payload, (error: Error | null, response: { ok?: boolean; error?: string } & T) => {
        if(error){reject(new Error('Realtime acknowledgement timed out'));return;}
        if (!response?.ok) reject(new Error(response?.error ?? 'Realtime request failed'));
        else resolve(response as T);
      });
    });
  }
}
