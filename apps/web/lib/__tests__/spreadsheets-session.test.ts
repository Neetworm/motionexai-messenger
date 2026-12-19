import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@motionexai/contracts';
import type { SpreadsheetClient, SpreadsheetEventHandler, SpreadsheetSnapshot, SpreadsheetSubscription } from '@motionexai/contracts';
import { SpreadsheetCellConflictError } from '../spreadsheets-api';
import { Session, pasteBlock } from '../../components/spreadsheets/session';

const id = '10000000-0000-0000-0000-000000000001';
const member = '20000000-0000-0000-0000-000000000001';
const snapshot = (revision: number, role: 'OWNER' | 'EDITOR' | 'VIEWER' = 'EDITOR', cells: SpreadsheetSnapshot['cells'] = []): SpreadsheetSnapshot => ({
  document: { id, title: 'Test sheet', ownerMembershipId: member, role, revision, updatedAt: new Date(0).toISOString() },
  rowCount: 200,
  columnCount: 26,
  cells,
});

function subscription(): SpreadsheetSubscription {
  return { getState: () => ({ connected: true, resynchronizing: false, revision: 0 }), reconnect: () => undefined, unsubscribe: vi.fn(async () => undefined) };
}

describe('spreadsheet presentation session', () => {
  it('cleans up an async subscription that resolves after unmount', async () => {
    let resolve!: (value: SpreadsheetSubscription) => void;
    const pending = new Promise<SpreadsheetSubscription>(done => { resolve = done; });
    const client = { subscribe: vi.fn(() => pending) } as unknown as SpreadsheetClient;
    const session = new Session(client, id, member, () => undefined);
    session.start();
    session.dispose();
    const sub = subscription();
    resolve(sub);
    await vi.waitFor(() => expect(sub.unsubscribe).toHaveBeenCalledOnce());
  });

  it('offers conflict resolution against the authoritative cell and retries Keep mine with a fresh operation ID', async () => {
    let handler!: SpreadsheetEventHandler;
    const sent: string[] = [];
    const sub = subscription();
    const client = {
      subscribe: vi.fn(async (_spreadsheetId: string, callback: SpreadsheetEventHandler) => { handler = callback; return sub; }),
      editCell: vi.fn(async (operation: { operationId: string; spreadsheetId: string; row: number; column: number; input: string; expectedCellVersion: number }) => {
        sent.push(operation.operationId);
        if (sent.length === 1) throw new SpreadsheetCellConflictError({ row: 0, column: 0, input: 'newer server value', version: 3 });
        return { operationId: operation.operationId, spreadsheetId: id, cell: { row: 0, column: 0, input: operation.input, version: 4 }, revision: 4 };
      }),
    } as unknown as SpreadsheetClient;
    const session = new Session(client, id, member, () => undefined);
    session.start();
    await vi.waitFor(() => expect(handler).toBeDefined());
    handler({ type: 'connection_state', spreadsheetId: id, connected: true });
    handler({ type: 'resynchronization_required', spreadsheetId: id, reason: 'initial_subscription', expectedRevision: null });
    handler({ type: 'resynchronized', spreadsheetId: id, snapshot: snapshot(2, 'EDITOR', [{ row: 0, column: 0, input: 'old', version: 2 }]) });
    session.type(0, 'mine');
    session.finish();
    await vi.waitFor(() => expect(session.local.get(0)?.issue).toBe('conflict'));
    expect(session.cells.get(0)).toEqual({ row: 0, column: 0, input: 'newer server value', version: 3 });
    session.resolve(0, true);
    await vi.waitFor(() => expect(session.local.has(0)).toBe(false));
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toBe(sent[0]);
    session.dispose();
  });

  it('keeps read-only drafts until the user resolves them and clears all private state on revocation', async () => {
    let handler!: SpreadsheetEventHandler;
    const editCell = vi.fn();
    const client = { subscribe: vi.fn(async (_id: string, callback: SpreadsheetEventHandler) => { handler = callback; return subscription(); }), editCell } as unknown as SpreadsheetClient;
    const session = new Session(client, id, member, () => undefined);
    session.start();
    await vi.waitFor(() => expect(handler).toBeDefined());
    handler({ type: 'connection_state', spreadsheetId: id, connected: true });
    handler({ type: 'resynchronized', spreadsheetId: id, snapshot: snapshot(0) });
    session.type(0, 'local draft');
    handler({ type: 'permission_changed', spreadsheetId: id, membershipId: member, role: 'VIEWER' });
    expect(session.writable).toBe(false);
    session.finish();
    expect(session.draft?.input).toBe('local draft');
    expect(editCell).not.toHaveBeenCalled();
    handler({ type: 'access_revoked', spreadsheetId: id });
    expect(session.revoked).toBe(true);
    expect(session.doc).toBeUndefined();
    expect(session.cells.size).toBe(0);
    expect(session.draft).toBeUndefined();
  });

  it('shows a recoverable sync error for an expired session instead of a permission revocation', async () => {
    const client = { subscribe: vi.fn(async () => { throw new ApiClientError({ code: 'UNAUTHENTICATED', status: 401, requestId: 'expired', message: 'session expired' }); }) } as unknown as SpreadsheetClient;
    const session = new Session(client, id, member, () => undefined);
    session.start();
    await vi.waitFor(() => expect(session.error).toBe(true));
    expect(session.revoked).toBe(false);
    expect(session.doc).toBeUndefined();
    session.dispose();
  });

  it('enforces per-cell paste limits before issuing batch writes', () => {
    expect(pasteBlock(0, 'x'.repeat(10_001))).toBeNull();
    expect(pasteBlock(0, 'a\tb\n1\t2')).toHaveLength(4);
  });
});
