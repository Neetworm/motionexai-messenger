import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, type CellEditOperation, type SpreadsheetRealtimeEvent, type SpreadsheetSnapshot } from '@motionexai/contracts';
import { MotionexSpreadsheetClient } from '../spreadsheets-api';

const spreadsheetId = '10000000-0000-0000-0000-000000000003';
const owner = '10000000-0000-0000-0000-000000000002';
const tenant = '10000000-0000-0000-0000-000000000001';

type AdapterTestAccess = {
  ensureSocket(): Promise<unknown>;
  socket: unknown;
  getSnapshot(id: string): Promise<SpreadsheetSnapshot>;
  onEvent(event: SpreadsheetRealtimeEvent): void;
  onConnect(): Promise<void>;
  onDisconnect(reason: string): void;
  request<T>(path: string, method?: string, body?: unknown): Promise<T>;
};

describe('production spreadsheet adapter resynchronization', () => {
  it('reconciles initial state, revision gaps, reconnects and subscription cleanup', async () => {
    let revision = 4;
    let unsubscribeAcks = 0;
    const socket = {
      connected: true,
      active: true,
      timeout: () => ({ emit: (event: string, _body: unknown, ack: (error: Error | null, result: unknown) => void) => { if (event === 'spreadsheet:unsubscribe') unsubscribeAcks++; ack(null, { ok: true, revision, role: 'OWNER' }); } }),
    };
    const client = new MotionexSpreadsheetClient({
      userId: owner,
      tenantId: tenant,
      runSessionRequest: async (_scope, task) => task('fixture-session-token', null),
      baseUrl: () => 'http://127.0.0.1:3001',
    });
    const adapter = client as unknown as AdapterTestAccess;
    adapter.socket = socket;
    adapter.ensureSocket = async () => socket;
    adapter.getSnapshot = async id => ({
      document: { id, title: 'Adapter test', ownerMembershipId: owner, role: 'OWNER', updatedAt: new Date(0).toISOString(), revision },
      rowCount: 200,
      columnCount: 26,
      cells: [],
    });
    const events: SpreadsheetRealtimeEvent[] = [];
    const subscription = await client.subscribe(spreadsheetId, event => events.push(event));
    expect(subscription.getState()).toMatchObject({ connected: true, resynchronizing: false, revision: 4 });
    expect(events).toContainEqual(expect.objectContaining({ type: 'resynchronization_required', reason: 'initial_subscription', expectedRevision: null }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'resynchronized', snapshot: expect.objectContaining({ document: expect.objectContaining({ revision: 4 }) }) }));

    revision = 6;
    adapter.onEvent({ type: 'cell_updated', spreadsheetId, operationId: '10000000-0000-0000-0000-000000000004', actorMembershipId: owner, cell: { row: 0, column: 0, input: 'new', version: 1 }, revision: 6 });
    await vi.waitFor(() => expect(subscription.getState()).toMatchObject({ resynchronizing: false, revision: 6 }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'resynchronization_required', reason: 'revision_gap', expectedRevision: 4, receivedRevision: 6 }));

    adapter.onDisconnect('transport closed');
    socket.connected = false;
    expect(subscription.getState().connected).toBe(false);
    revision = 7;
    socket.connected = true;
    await adapter.onConnect();
    await vi.waitFor(() => expect(subscription.getState()).toMatchObject({ connected: true, resynchronizing: false, revision: 7 }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'resynchronization_required', reason: 'reconnected', expectedRevision: 6, receivedRevision: 7 }));

    const duplicate = await client.subscribe(spreadsheetId, () => undefined);
    await subscription.unsubscribe();
    expect(unsubscribeAcks).toBe(0);
    await duplicate.unsubscribe();
    expect(unsubscribeAcks).toBe(1);
    expect(subscription.getState().revision).toBe(7);
    client.dispose();
  });

  it('keeps the subscription recoverable after auth expiry, but still revokes confirmed missing access', async () => {
    let revision = 1;
    const socket = {
      connected: true,
      active: true,
      timeout: () => ({ emit: (_event: string, _body: unknown, ack: (error: Error | null, result: unknown) => void) => ack(null, { ok: true, revision, role: 'EDITOR' }) }),
    };
    const client = new MotionexSpreadsheetClient({ userId: owner, tenantId: tenant, runSessionRequest: async (_scope, task) => task('fixture-session-token', null), baseUrl: () => 'http://127.0.0.1:3001' });
    const adapter = client as unknown as AdapterTestAccess;
    adapter.socket = socket;
    adapter.ensureSocket = async () => socket;
    adapter.getSnapshot = async id => ({ document: { id, title: 'Session renewal', ownerMembershipId: owner, role: 'EDITOR', updatedAt: new Date(0).toISOString(), revision }, rowCount: 200, columnCount: 26, cells: [] });
    const events: SpreadsheetRealtimeEvent[] = [];
    const subscription = await client.subscribe(spreadsheetId, event => events.push(event));

    adapter.getSnapshot = async () => { throw new ApiClientError({ code: 'UNAUTHENTICATED', status: 401, requestId: 'renewal-1', message: 'session expired' }); };
    adapter.onEvent({ type: 'cell_updated', spreadsheetId, operationId: '10000000-0000-0000-0000-000000000014', actorMembershipId: owner, cell: { row: 0, column: 0, input: 'buffered', version: 1 }, revision: 3 });
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'connection_state', reason: 'Snapshot resynchronization failed. Reconnect or retry.' })));
    expect(events.some(event => event.type === 'access_revoked')).toBe(false);
    expect(subscription.getState()).toMatchObject({ resynchronizing: true, revision: 1 });

    adapter.getSnapshot = async () => { throw new ApiClientError({ code: 'NOT_FOUND', status: 404, requestId: 'revoke-1', message: 'not found' }); };
    revision = 3;
    await adapter.onConnect();
    await vi.waitFor(() => expect(events.some(event => event.type === 'access_revoked')).toBe(true));
    await subscription.unsubscribe();
    client.dispose();
  });

  it('reconnects after a server-initiated session disconnect without revoking the spreadsheet', async () => {
    vi.useFakeTimers();
    try {
      const socket = {
        connected: true,
        active: true,
        connect: vi.fn(),
        timeout: () => ({ emit: (_event: string, _body: unknown, ack: (error: Error | null, result: unknown) => void) => ack(null, { ok: true, revision: 1, role: 'EDITOR' }) }),
      };
      const client = new MotionexSpreadsheetClient({ userId: owner, tenantId: tenant, runSessionRequest: async (_scope, task) => task('fixture-session-token', null), baseUrl: () => 'http://127.0.0.1:3001' });
      const adapter = client as unknown as AdapterTestAccess;
      adapter.socket = socket;
      adapter.ensureSocket = async () => socket;
      adapter.getSnapshot = async id => ({ document: { id, title: 'Reconnect', ownerMembershipId: owner, role: 'EDITOR', updatedAt: new Date(0).toISOString(), revision: 1 }, rowCount: 200, columnCount: 26, cells: [] });
      const events: SpreadsheetRealtimeEvent[] = [];
      const subscription = await client.subscribe(spreadsheetId, event => events.push(event));
      socket.connected = false;
      socket.active = false;
      adapter.onDisconnect('io server disconnect');
      await vi.advanceTimersByTimeAsync(500);
      expect(socket.connect).toHaveBeenCalledOnce();
      expect(subscription.getState().connected).toBe(false);
      expect(events.some(event => event.type === 'access_revoked')).toBe(false);
      await subscription.unsubscribe();
      client.dispose();
    } finally { vi.useRealTimers(); }
  });

  it('resolves a stale cell write through an authorized snapshot and returns the authoritative cell', async () => {
    const client = new MotionexSpreadsheetClient({
      userId: owner,
      tenantId: tenant,
      runSessionRequest: async (_scope, task) => task('fixture-session-token', null),
      baseUrl: () => 'http://127.0.0.1:3001',
    });
    const adapter = client as unknown as AdapterTestAccess;
    adapter.request = async <T>(path: string) => {
      if (path.endsWith('/cells')) throw new ApiClientError({ code: 'CELL_VERSION_CONFLICT', status: 409, requestId: 'request-1', message: 'stale' });
      return {
        document: { id: spreadsheetId, title: 'Conflict', ownerMembershipId: owner, role: 'OWNER', updatedAt: new Date(0).toISOString(), revision: 8 },
        rowCount: 200, columnCount: 26, cells: [{ row: 2, column: 3, input: '', version: 5 }],
      } as T;
    };
    const operation: CellEditOperation = { operationId: '10000000-0000-0000-0000-000000000005', spreadsheetId, row: 2, column: 3, input: 'mine', expectedCellVersion: 4 };
    await expect(client.editCell(operation)).rejects.toMatchObject({ code: 'CELL_VERSION_CONFLICT', status: 409, cell: { row: 2, column: 3, input: '', version: 5 } });
    client.dispose();
  });
});
