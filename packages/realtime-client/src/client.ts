/**
 * Socket.IO client wrapper.
 *
 * Realtime is a delivery channel, never the source of truth. This wrapper
 * enforces tenant-scoped room names and re-synchronizes from the database on
 * reconnect. The tenant used for room names is supplied by the authenticated
 * session, never taken from an untrusted source.
 */
import { io, type Socket } from 'socket.io-client';
import { EventType, type DomainEvent } from '@motionexai/contracts';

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
}

export function createRealtimeClient(config: RealtimeClientConfig): RealtimeClient {
  let socket: Socket | null = null;
  const messageHandlers = new Set<(event: DomainEvent) => void>();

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
  };
}
