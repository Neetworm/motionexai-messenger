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
