'use client';

import * as React from 'react';
import { ApiClient } from '@motionexai/api-client';
import { createRealtimeClient } from '@motionexai/realtime-client';
import type { RealtimeClient } from '@motionexai/realtime-client';
import { ApiClientError } from '@motionexai/contracts';
import type { CellEditOperation, CellEditResult, SpreadsheetCell, SpreadsheetCellUpdatedEvent, SpreadsheetClient as SpreadsheetClientContract, SpreadsheetCollaborator, SpreadsheetEventHandler, SpreadsheetGrantRole, SpreadsheetMemberOption, SpreadsheetRealtimeEvent, SpreadsheetRole, SpreadsheetSnapshot, SpreadsheetSubscription, SpreadsheetSubscriptionState, SpreadsheetSummary } from '@motionexai/contracts';
import { SPREADSHEET_PATHS } from '@motionexai/contracts';
import type { SessionRequestRunner } from './workspace-api';
import { useAuth } from './auth-provider';
import { getApiBaseUrl } from './env';

export interface SpreadsheetClientConfig {
  readonly userId: string;
  readonly tenantId: string;
  readonly runSessionRequest: SessionRequestRunner;
  readonly baseUrl?: () => string;
}

interface SubscriptionEntry {
  readonly spreadsheetId: string;
  readonly handler: SpreadsheetEventHandler;
  readonly state: SpreadsheetSubscriptionState;
  readonly buffered: SpreadsheetCellUpdatedEvent[];
  active: boolean;
  initializeTask: Promise<void> | null;
  resyncTask: Promise<void> | null;
}

interface Ack { ok?: boolean; error?: string; revision?: number; role?: SpreadsheetRole }
type Socket = Awaited<ReturnType<RealtimeClient['connect']>>;

/** Conflict enriched with the authorized current cell, including versioned clears. */
export class SpreadsheetCellConflictError extends ApiClientError {
  readonly cell: SpreadsheetCell;
  constructor(cell: SpreadsheetCell, requestId = 'unknown') {
    super({ code: 'CELL_VERSION_CONFLICT', status: 409, requestId, message: 'This cell changed while you were editing it.' });
    this.name = 'SpreadsheetCellConflictError';
    this.cell = cell;
  }
}

/** Production adapter bound to a single verified application user and workspace. */
export class MotionexSpreadsheetClient implements SpreadsheetClientContract {
  readonly scopeKey: string;
  private readonly entries = new Map<string, Set<SubscriptionEntry>>();
  private readonly knownRevisions = new Map<string, number>();
  private realtime: ReturnType<typeof createRealtimeClient> | null = null;
  private socket: Socket | null = null;
  private generation = 0;
  private opening: Promise<Socket> | null = null;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private readonly socketListeners: Array<() => void> = [];

  constructor(private readonly config: SpreadsheetClientConfig) {
    this.scopeKey = `${config.userId}:${config.tenantId}`;
  }

  private request<T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('Spreadsheet client is closed. Reopen the workspace view.'));
    return this.config.runSessionRequest({ userId: this.config.userId, tenantId: this.config.tenantId }, async token => {
      const client = new ApiClient({ baseUrl: (this.config.baseUrl ?? getApiBaseUrl)(), getToken: () => token, timeoutMs: 20_000 });
      return (await client.request<T>(path, { method, ...(body === undefined ? {} : { body }), signal })).data;
    }, signal);
  }

  list(): Promise<SpreadsheetSummary[]> { return this.request(SPREADSHEET_PATHS.root); }
  create(title: string): Promise<SpreadsheetSummary> { return this.request(SPREADSHEET_PATHS.root, 'POST', { title }); }

  async getSnapshot(spreadsheetId: string): Promise<SpreadsheetSnapshot> {
    const snapshot = await this.request<SpreadsheetSnapshot>(SPREADSHEET_PATHS.snapshot(spreadsheetId));
    this.knownRevisions.set(spreadsheetId, Math.max(this.knownRevisions.get(spreadsheetId) ?? 0, snapshot.document.revision));
    return snapshot;
  }

  rename(spreadsheetId: string, title: string): Promise<SpreadsheetSummary> { return this.request(SPREADSHEET_PATHS.snapshot(spreadsheetId), 'PATCH', { title }); }
  async remove(spreadsheetId: string): Promise<void> { await this.request<void>(SPREADSHEET_PATHS.snapshot(spreadsheetId), 'DELETE'); }
  listCollaborators(spreadsheetId: string): Promise<SpreadsheetCollaborator[]> { return this.request(SPREADSHEET_PATHS.collaborators(spreadsheetId)); }

  searchMembers(query: string): Promise<SpreadsheetMemberOption[]> {
    return this.request(`${SPREADSHEET_PATHS.members}?${new URLSearchParams({ q: query })}`);
  }

  share(spreadsheetId: string, membershipIds: string[], role: SpreadsheetGrantRole): Promise<SpreadsheetCollaborator[]> {
    return this.request(SPREADSHEET_PATHS.collaborators(spreadsheetId), 'POST', { membershipIds, role });
  }

  changeRole(spreadsheetId: string, membershipId: string, role: SpreadsheetGrantRole): Promise<SpreadsheetCollaborator> {
    return this.request(SPREADSHEET_PATHS.collaborator(spreadsheetId, membershipId), 'PATCH', { role });
  }

  async revoke(spreadsheetId: string, membershipId: string): Promise<void> {
    await this.request<void>(SPREADSHEET_PATHS.collaborator(spreadsheetId, membershipId), 'DELETE');
  }

  async editCell(operation: CellEditOperation): Promise<CellEditResult> {
    try {
      return await this.request(SPREADSHEET_PATHS.cell(operation.spreadsheetId), 'POST', operation);
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.code !== 'CELL_VERSION_CONFLICT') throw error;
      const snapshot = await this.getSnapshot(operation.spreadsheetId);
      const cell = snapshot.cells.find(value => value.row === operation.row && value.column === operation.column)
        ?? { row: operation.row, column: operation.column, input: '', version: 0 };
      throw new SpreadsheetCellConflictError(cell, error.requestId);
    }
  }

  async subscribe(spreadsheetId: string, eventHandler: SpreadsheetEventHandler): Promise<SpreadsheetSubscription> {
    if (this.disposed) throw new Error('Spreadsheet client is closed. Reopen the workspace view.');
    const entry: SubscriptionEntry = { spreadsheetId, handler: eventHandler, state: { connected: false, resynchronizing: false, revision: this.knownRevisions.get(spreadsheetId) ?? null }, buffered: [], active: true, initializeTask: null, resyncTask: null };
    let group = this.entries.get(spreadsheetId);
    if (!group) { group = new Set(); this.entries.set(spreadsheetId, group); }
    group.add(entry);
    try {
      const socket = await this.ensureSocket();
      if (entry.active && socket.connected) await this.initialize(entry, 'initial_subscription');
    } catch (error) {
      this.removeEntry(entry);
      throw error;
    }
    return {
      getState: () => ({ ...entry.state, connected: entry.state.connected && !!this.socket?.connected }),
      reconnect: () => { if (this.socket && !this.socket.connected && !this.socket.active) this.socket.connect(); },
      unsubscribe: async () => {
        if (!entry.active) return;
        const group = this.entries.get(spreadsheetId);
        if (group?.size === 1 && this.socket?.connected) {
          try { await this.emitAck(this.socket, 'spreadsheet:unsubscribe', { spreadsheetId }); } catch { /* session expiry also clears server rooms */ }
        }
        this.removeEntry(entry);
      },
    };
  }

  private async ensureSocket(): Promise<Socket> {
    if (this.socket) return this.socket;
    if (this.opening) return this.opening;
    const generation = this.generation;
    const realtime = createRealtimeClient({
      url: new URL((this.config.baseUrl ?? getApiBaseUrl)()).origin,
      getToken: () => this.config.runSessionRequest({ userId: this.config.userId, tenantId: this.config.tenantId }, token => Promise.resolve(token)),
    });
    this.realtime = realtime;
    this.opening = realtime.connect().then(socket => {
      if (this.disposed || generation !== this.generation) { realtime.disconnect(); throw new Error('Workspace changed while opening spreadsheet realtime.'); }
      this.socket = socket;
      const connect = () => { if (generation === this.generation) void this.onConnect(); };
      const disconnect = (reason: string) => { if (generation === this.generation) this.onDisconnect(reason); };
      const error = (cause?: Error) => {
        if (generation !== this.generation) return;
        this.onDisconnect(cause?.message === 'unauthorized' ? 'Session changed; reconnecting with the current session.' : 'Realtime connection unavailable.');
        this.scheduleReconnect(socket);
      };
      const incoming = (event: SpreadsheetRealtimeEvent) => { if (generation === this.generation) this.onEvent(event); };
      const revoked = (event: { spreadsheetId?: string }) => {
        if (generation !== this.generation || typeof event?.spreadsheetId !== 'string') return;
        const id = event.spreadsheetId;
        for (const entry of [...(this.entries.get(id) ?? [])]) {
          if (!entry.active) continue;
          entry.handler({ type: 'access_revoked', spreadsheetId: id });
          this.removeEntry(entry);
        }
      };
      const reconnectFailed = () => { if (generation === this.generation) this.scheduleReconnect(socket); };
      socket.on('connect', connect); socket.on('disconnect', disconnect); socket.on('connect_error', error);
      socket.io.on('reconnect_failed', reconnectFailed);
      socket.on('spreadsheet:event', incoming); socket.on('spreadsheet:access_revoked', revoked);
      this.socketListeners.push(() => { socket.off('connect', connect); socket.off('disconnect', disconnect); socket.off('connect_error', error); socket.io.off('reconnect_failed', reconnectFailed); socket.off('spreadsheet:event', incoming); socket.off('spreadsheet:access_revoked', revoked); });
      if (socket.connected) connect(); else if (!socket.active) socket.connect();
      return socket;
    }).finally(() => { this.opening = null; });
    return this.opening;
  }

  private async onConnect(): Promise<void> {
    this.reconnectAttempt = 0;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const entries of [...this.entries.values()]) for (const entry of [...entries]) {
      entry.state.connected = true;
      entry.handler({ type: 'connection_state', spreadsheetId: entry.spreadsheetId, connected: true });
      void this.initialize(entry, 'reconnected').catch(error => {
        if (this.isAccessDenied(error)) this.revokeEntry(entry);
        else if (entry.active) {
          entry.state.resynchronizing = true;
          entry.handler({ type: 'connection_state', spreadsheetId: entry.spreadsheetId, connected: !!this.socket?.connected, reason: 'Spreadsheet synchronization failed.' });
        }
      });
    }
  }

  private onDisconnect(reason: string): void {
    for (const entries of this.entries.values()) for (const entry of entries) {
      entry.state.connected = false;
      entry.handler({ type: 'connection_state', spreadsheetId: entry.spreadsheetId, connected: false, reason });
    }
    if (this.socket) this.scheduleReconnect(this.socket);
  }

  /** Socket.IO does not retry a server-initiated disconnect. Reconnect with a
   * fresh token from the bound AuthProvider; authorization is rechecked by the
   * server before the spreadsheet room is joined again. */
  private scheduleReconnect(socket: Socket): void {
    if (this.disposed || !this.entries.size || this.socket !== socket || socket.connected || this.reconnectTimer) return;
    const delay = Math.min(10_000, 500 * 2 ** Math.min(this.reconnectAttempt++, 5));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed || !this.entries.size || this.socket !== socket || socket.connected) return;
      if (socket.active) { this.scheduleReconnect(socket); return; }
      try { socket.connect(); } catch { this.scheduleReconnect(socket); }
    }, delay);
  }

  private initialize(entry: SubscriptionEntry, reason: 'initial_subscription' | 'reconnected'): Promise<void> {
    if (entry.initializeTask) return entry.initializeTask;
    entry.initializeTask = this.initializeNow(entry, reason).finally(() => { entry.initializeTask = null; });
    return entry.initializeTask;
  }

  private async initializeNow(entry: SubscriptionEntry, reason: 'initial_subscription' | 'reconnected'): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected || !entry.active) return;
    entry.state.connected = true;
    const ack = await this.emitAck(socket, 'spreadsheet:subscribe', { spreadsheetId: entry.spreadsheetId });
    if (!ack.ok || !Number.isInteger(ack.revision)) {
      if (ack.error === 'not_found') throw new ApiClientError({ code: 'NOT_FOUND', status: 404, requestId: 'unknown', message: 'Spreadsheet is unavailable or access was revoked.' });
      if (ack.error === 'unauthorized') throw new ApiClientError({ code: 'UNAUTHENTICATED', status: 401, requestId: 'unknown', message: 'Spreadsheet session is not authorized. Renew the session and retry.' });
      throw new ApiClientError({ code: 'INTERNAL_ERROR', status: 0, requestId: 'unknown', message: 'Spreadsheet subscription is temporarily unavailable.' });
    }
    const known = entry.state.revision ?? this.knownRevisions.get(entry.spreadsheetId) ?? null;
    await this.resynchronize(entry, reason, known, ack.revision);
  }

  private async resynchronize(entry: SubscriptionEntry, reason: 'initial_subscription' | 'reconnected' | 'revision_gap', expectedRevision: number | null, receivedRevision?: number): Promise<void> {
    if (!entry.active) return;
    if (entry.resyncTask) return entry.resyncTask;
    entry.resyncTask = this.resynchronizeNow(entry, reason, expectedRevision, receivedRevision).finally(() => { entry.resyncTask = null; });
    return entry.resyncTask;
  }

  private async resynchronizeNow(entry: SubscriptionEntry, reason: 'initial_subscription' | 'reconnected' | 'revision_gap', expectedRevision: number | null, receivedRevision?: number): Promise<void> {
    entry.state.resynchronizing = true;
    entry.handler({ type: 'resynchronization_required', spreadsheetId: entry.spreadsheetId, reason, expectedRevision, ...(receivedRevision === undefined ? {} : { receivedRevision }) });
    try {
      for (let attempt = 0; attempt < 4 && entry.active; attempt++) {
        const snapshot = await this.getSnapshot(entry.spreadsheetId);
        if (!entry.active) return;
        const required = Math.max(entry.state.revision ?? 0, receivedRevision ?? 0, ...entry.buffered.map(event => event.revision));
        if (snapshot.document.revision < required) continue;
        this.knownRevisions.set(entry.spreadsheetId, Math.max(this.knownRevisions.get(entry.spreadsheetId) ?? 0, snapshot.document.revision));
        entry.state.revision = Math.max(entry.state.revision ?? 0, snapshot.document.revision);
        entry.handler({ type: 'resynchronized', spreadsheetId: entry.spreadsheetId, snapshot });
        const buffered = entry.buffered.splice(0).sort((a, b) => a.revision - b.revision);
        let gap = false;
        for (const event of buffered) {
          if (event.revision <= entry.state.revision!) continue;
          if (event.revision !== entry.state.revision! + 1) { entry.buffered.push(event); gap = true; continue; }
          this.applyCellEvent(entry, event);
        }
        if (gap) continue;
        entry.state.resynchronizing = false;
        return;
      }
      throw new Error('The spreadsheet kept changing during synchronization.');
    } catch (error) {
      if (entry.active && this.isAccessDenied(error)) this.revokeEntry(entry);
      else if (entry.active) {
        entry.state.resynchronizing = true;
        entry.handler({ type: 'connection_state', spreadsheetId: entry.spreadsheetId, connected: !!this.socket?.connected, reason: 'Snapshot resynchronization failed. Reconnect or retry.' });
      }
      if (reason === 'initial_subscription' && entry.active) throw error;
    }
  }

  private onEvent(event: SpreadsheetRealtimeEvent): void {
    if (!event || typeof event !== 'object' || typeof event.spreadsheetId !== 'string') return;
    const entries = this.entries.get(event.spreadsheetId);
    if (!entries?.size) return;
    if (event.type === 'access_revoked') {
      for (const entry of [...entries]) { entry.handler(event); this.removeEntry(entry, true); }
      return;
    }
    if (event.type === 'cell_updated') {
      for (const entry of entries) {
        if (entry.state.resynchronizing) entry.buffered.push(event);
        else this.applyCellEvent(entry, event);
      }
      return;
    }
    for (const entry of entries) entry.handler(event);
  }

  private applyCellEvent(entry: SubscriptionEntry, event: SpreadsheetCellUpdatedEvent): void {
    if (entry.state.resynchronizing) {
      entry.buffered.push(event);
      return;
    }
    if (entry.state.revision === null) {
      entry.buffered.push(event);
      void this.resynchronize(entry, 'revision_gap', null, event.revision);
      return;
    }
    if (event.revision <= entry.state.revision) return;
    if (event.revision !== entry.state.revision + 1) {
      entry.buffered.push(event);
      if (!entry.state.resynchronizing) void this.resynchronize(entry, 'revision_gap', entry.state.revision, event.revision);
      return;
    }
    entry.state.revision = event.revision;
    this.knownRevisions.set(entry.spreadsheetId, Math.max(this.knownRevisions.get(entry.spreadsheetId) ?? 0, event.revision));
    entry.handler(event);
  }

  private emitAck(socket: Socket, event: string, body: unknown): Promise<Ack> {
    return new Promise((resolve, reject) => {
      socket.timeout(5_000).emit(event, body, (err: Error | null, response?: Ack) => {
        if (err || !response) reject(new ApiClientError({ code: 'INTERNAL_ERROR', status: 0, requestId: 'unknown', message: 'Realtime acknowledgement unavailable. Reconnect and synchronize.' }));
        else resolve(response);
      });
    });
  }

  private isAccessDenied(error: unknown): boolean {
    return error instanceof ApiClientError && [403, 404].includes(error.status);
  }

  private revokeEntry(entry: SubscriptionEntry): void {
    if (!entry.active) return;
    entry.handler({ type: 'access_revoked', spreadsheetId: entry.spreadsheetId });
    this.removeEntry(entry, true);
  }

  private removeEntry(entry: SubscriptionEntry, forgetRevision = false): void {
    entry.active = false;
    const group = this.entries.get(entry.spreadsheetId);
    group?.delete(entry);
    if (!group?.size) this.entries.delete(entry.spreadsheetId);
    if (forgetRevision && !this.entries.has(entry.spreadsheetId)) this.knownRevisions.delete(entry.spreadsheetId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const entries of this.entries.values()) for (const entry of entries) entry.active = false;
    this.entries.clear(); this.knownRevisions.clear();
    for (const cleanup of this.socketListeners.splice(0)) cleanup();
    this.realtime?.disconnect(); this.realtime = null; this.socket = null; this.opening = null;
  }
}

export function createSpreadsheetClient(config: SpreadsheetClientConfig): SpreadsheetClientContract {
  return new MotionexSpreadsheetClient(config);
}

/** Client hook scoped to the verified AuthProvider identity and active workspace. */
export function useSpreadsheetClient(): SpreadsheetClientContract | null {
  const auth = useAuth();
  const userId = auth.status === 'authenticated' ? auth.identity?.userId ?? null : null;
  const tenantId = auth.status === 'authenticated' ? auth.activeWorkspace?.tenantId ?? null : null;
  const [client, setClient] = React.useState<MotionexSpreadsheetClient | null>(null);
  React.useEffect(() => {
    if (!userId || !tenantId) { setClient(null); return; }
    const current = new MotionexSpreadsheetClient({ userId, tenantId, runSessionRequest: auth.runSessionRequest });
    setClient(current);
    return () => { current.dispose(); };
  }, [userId, tenantId, auth.runSessionRequest]);
  return client?.scopeKey === `${userId}:${tenantId}` ? client : null;
}
