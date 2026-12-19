import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '../../auth/rbac.service';
import type { PrismaService } from '../../database/prisma.service';
import { SpreadsheetsService } from '../spreadsheets.service';
import { editOperation, grantRole, memberIds, spreadsheetTitle } from '../policy';

const tenant = '10000000-0000-0000-0000-000000000001';
const otherTenant = '10000000-0000-0000-0000-000000000009';
const sheetId = '20000000-0000-0000-0000-000000000001';
const ownerId = '30000000-0000-0000-0000-000000000001';
const editorId = '30000000-0000-0000-0000-000000000002';
const viewerId = '30000000-0000-0000-0000-000000000003';
const operationA = '40000000-0000-0000-0000-000000000001';
const operationB = '40000000-0000-0000-0000-000000000002';
const date = new Date('2026-12-16T00:00:00.000Z');

interface FixtureOptions { tenantId?: string; membershipId?: string; grantRole?: 'EDITOR' | 'VIEWER'; owner?: string }

function fixture(options: FixtureOptions = {}) {
  const actor: ActorContext = { userId: '50000000-0000-0000-0000-000000000001', tenantId: options.tenantId ?? tenant, role: 'member' as never };
  const membershipId = options.membershipId ?? ownerId;
  const row = { id: sheetId, tenantId: tenant, ownerMembershipId: options.owner ?? ownerId, title: 'Pilot sheet', revision: 0, createdAt: date, updatedAt: date };
  const cells = new Map<string, { tenantId: string; spreadsheetId: string; row: number; column: number; input: string; version: number; updatedAt: Date }>();
  const operations = new Map<string, { spreadsheetId: string; membershipId: string; payloadHash: string; result: unknown }>();
  const collaborators = new Map<string, { membershipId: string; role: 'EDITOR' | 'VIEWER' }>();
  let transactionQueue = Promise.resolve();
  const tx = {
    spreadsheetDocument: {
      findFirst: vi.fn(async (args: Record<string, any>) => {
        if (args.where.tenantId !== row.tenantId || args.where.id !== sheetId) return null;
        if (args.select?.collaborators) return { ownerMembershipId: row.ownerMembershipId, collaborators: membershipId === row.ownerMembershipId ? [] : options.grantRole ? [{ role: options.grantRole }] : [] };
        if (args.include?.owner) return {
          ...row,
          owner: { user: { displayName: 'Owner', email: 'owner@example.test', emailVerified: true } },
          collaborators: [...collaborators.values()].map(value => ({ ...value, createdAt: date, membership: { user: { displayName: 'Collaborator', email: null, emailVerified: false } } })),
        };
        return { ...row };
      }),
      findMany: vi.fn(async () => [{ ...row, collaborators: [] }]),
      create: vi.fn(async ({ data }: any) => ({ ...row, ...data })),
      update: vi.fn(async ({ data }: any) => { row.title = data.title ?? row.title; row.revision += typeof data.revision === 'object' ? data.revision.increment : 0; row.updatedAt = date; return { ...row }; }),
      delete: vi.fn(async () => undefined),
    },
    spreadsheetCell: {
      findMany: vi.fn(async () => [...cells.values()]),
      findUnique: vi.fn(async ({ where }: any) => cells.get(`${where.tenantId_spreadsheetId_row_column.row}:${where.tenantId_spreadsheetId_row_column.column}`) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const { row: cellRow, column } = where.tenantId_spreadsheetId_row_column;
        const key = `${cellRow}:${column}`;
        const value = { ...(cells.get(key) ?? create), ...update, updatedAt: date };
        cells.set(key, value);
        return value;
      }),
    },
    spreadsheetEditOperation: {
      findUnique: vi.fn(async ({ where }: any) => operations.get(where.tenantId_operationId.operationId) ?? null),
      create: vi.fn(async ({ data }: any) => { operations.set(data.operationId, { spreadsheetId: data.spreadsheetId, membershipId: data.membershipId, payloadHash: data.payloadHash, result: data.result }); return data; }),
    },
    spreadsheetOutboxEvent: {
      create: vi.fn(async ({ data }: any) => data),
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    spreadsheetCollaborator: {
      findUnique: vi.fn(async ({ where }: any) => collaborators.get(where.tenantId_spreadsheetId_membershipId.membershipId) ?? null),
      create: vi.fn(async ({ data }: any) => { collaborators.set(data.membershipId, { membershipId: data.membershipId, role: data.role }); return data; }),
      update: vi.fn(async ({ where, data }: any) => { const id = where.tenantId_spreadsheetId_membershipId.membershipId; const value = { membershipId: id, role: data.role }; collaborators.set(id, value); return value; }),
      delete: vi.fn(async ({ where }: any) => collaborators.delete(where.tenantId_spreadsheetId_membershipId.membershipId)),
    },
    membership: { findMany: vi.fn(async ({ where }: any) => {
      if (where.id?.in) return where.id.in.filter((id: string) => id !== viewerId || options.grantRole !== 'VIEWER').map((id: string) => ({ id }));
      const active = [row.ownerMembershipId, ...collaborators.keys()];
      return active.filter(id => id !== where.id?.not).map(id => ({ id }));
    }) },
    notificationJob: { createMany: vi.fn(async (_args: { data: Array<{ membershipId: string; spreadsheetId: string; kind: string; eventKey: string }>; skipDuplicates?: boolean }) => ({ count: 0 })) },
  };
  const db = {
    transactionWithTenant: vi.fn(async (_tenant: string, work: (tx: any) => Promise<unknown>) => {
      const previous = transactionQueue;
      let release!: () => void;
      transactionQueue = new Promise<void>(resolve => { release = resolve; });
      await previous;
      try { return await work(tx); } finally { release(); }
    }),
  };
  const rbac = { currentActor: vi.fn(async (_tx: unknown, value: ActorContext) => ({ ...value, membershipId, role: value.role })) };
  const audit = { record: vi.fn(async () => undefined) };
  const service = new SpreadsheetsService(db as unknown as PrismaService, rbac as never, audit as never);
  return { actor, service, tx, db, rbac, audit, cells, operations, collaborators, row };
}

function operation(id: string, row = 0, column = 0, input = 'hello', expectedCellVersion = 0) {
  return { operationId: id, spreadsheetId: sheetId, row, column, input, expectedCellVersion };
}

describe('spreadsheet input policy', () => {
  it('validates titles, grant roles, membership batches, grid bounds, cell length, and UUIDs', () => {
    expect(spreadsheetTitle('  Budget  ')).toBe('Budget');
    expect(grantRole('EDITOR')).toBe('EDITOR');
    expect(memberIds([editorId])).toEqual([editorId]);
    expect(editOperation(operation(operationA))).toMatchObject({ operationId: operationA, expectedCellVersion: 0 });
    expect(() => spreadsheetTitle(' ')).toThrow();
    expect(() => spreadsheetTitle('x'.repeat(201))).toThrow();
    expect(() => grantRole('OWNER')).toThrow();
    expect(() => memberIds([editorId, editorId])).toThrow();
    expect(() => editOperation(operation(operationA, 200))).toThrow();
    expect(() => editOperation(operation(operationA, 0, 26))).toThrow();
    expect(() => editOperation(operation(operationA, 0, 0, 'x'.repeat(10_001)))).toThrow();
    expect(() => editOperation(operation('bad'))).toThrow();
  });
});

describe('SpreadsheetsService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates a document owned by the server-resolved membership and lists it as OWNER', async () => {
    const f = fixture();
    const created = await f.service.create(f.actor, 'Planning');
    expect(created).toMatchObject({ id: sheetId, title: 'Planning', ownerMembershipId: ownerId, role: 'OWNER', revision: 0 });
    expect(f.tx.spreadsheetDocument.create).toHaveBeenCalledWith({ data: { tenantId: tenant, ownerMembershipId: ownerId, title: 'Planning' } });
    expect(f.audit.record).toHaveBeenCalledOnce();
    const listed = await f.service.list(f.actor);
    expect(listed[0]?.role).toBe('OWNER');
  });

  it('returns shared access to active editors and viewers while keeping viewers read-only', async () => {
    const editor = fixture({ membershipId: editorId, grantRole: 'EDITOR' });
    expect((await editor.service.getSnapshot(editor.actor, sheetId)).document.role).toBe('EDITOR');
    const viewer = fixture({ membershipId: viewerId, grantRole: 'VIEWER' });
    expect((await viewer.service.getSnapshot(viewer.actor, sheetId)).document.role).toBe('VIEWER');
    await expect(viewer.service.editCell(viewer.actor, operation(operationA))).rejects.toBeInstanceOf(ForbiddenException);
    expect(viewer.tx.spreadsheetCell.upsert).not.toHaveBeenCalled();
  });

  it('hides cross-tenant spreadsheets and fails closed after active membership verification fails', async () => {
    const f = fixture({ tenantId: otherTenant });
    await expect(f.service.getSnapshot(f.actor, sheetId)).rejects.toBeInstanceOf(NotFoundException);
    f.rbac.currentActor.mockRejectedValueOnce(new ForbiddenException('Active workspace membership required'));
    await expect(f.service.list(f.actor)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('shares to multiple active members atomically, persists grants, creates notifications, and audits grants', async () => {
    const f = fixture();
    await f.service.share(f.actor, sheetId, [editorId, viewerId], 'EDITOR');
    expect(f.collaborators.size).toBe(2);
    expect(f.tx.membership.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: tenant, status: 'active', id: { in: [editorId, viewerId] } } }));
    expect(f.tx.notificationJob.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.arrayContaining([expect.objectContaining({ membershipId: editorId, kind: 'spreadsheet_shared', spreadsheetId: sheetId })]) }));
    expect(f.audit.record).toHaveBeenCalledTimes(2);
  });

  it('conflicts on a stale cell version and does not persist a second write', async () => {
    const f = fixture();
    f.cells.set('0:0', { tenantId: tenant, spreadsheetId: sheetId, row: 0, column: 0, input: '', version: 2, updatedAt: date });
    await expect(f.service.editCell(f.actor, operation(operationA))).rejects.toBeInstanceOf(ConflictException);
    expect(f.tx.spreadsheetCell.upsert).not.toHaveBeenCalled();
    expect(f.tx.spreadsheetEditOperation.create).not.toHaveBeenCalled();
  });

  it('persists empty-cell clears with a higher version and document revision', async () => {
    const f = fixture();
    f.cells.set('1:2', { tenantId: tenant, spreadsheetId: sheetId, row: 1, column: 2, input: 'old', version: 3, updatedAt: date });
    const result = await f.service.editCell(f.actor, operation(operationA, 1, 2, '', 3));
    expect(result).toMatchObject({ cell: { row: 1, column: 2, input: '', version: 4 }, revision: 1 });
    expect(f.tx.spreadsheetOutboxEvent.create).toHaveBeenCalledOnce();
  });

  it('makes different-cell concurrent edits both succeed and serializes same-cell stale writes', async () => {
    const f = fixture();
    const [a, b] = await Promise.all([f.service.editCell(f.actor, operation(operationA, 0, 0, 'A')), f.service.editCell(f.actor, operation(operationB, 0, 1, 'B'))]);
    expect([a.revision, b.revision].sort()).toEqual([1, 2]);
    const g = fixture();
    const results = await Promise.allSettled([g.service.editCell(g.actor, operation(operationA, 0, 0, 'A')), g.service.editCell(g.actor, operation(operationB, 0, 0, 'B'))]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('returns the persisted result for an exact operation retry and rejects payload reuse', async () => {
    const f = fixture();
    const request = operation(operationA);
    const payloadHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const result = { operationId: operationA, spreadsheetId: sheetId, cell: { row: 0, column: 0, input: 'hello', version: 1 }, revision: 1 };
    f.operations.set(operationA, { spreadsheetId: sheetId, membershipId: ownerId, payloadHash, result });
    await expect(f.service.editCell(f.actor, request)).resolves.toEqual(result);
    expect(f.tx.spreadsheetCell.upsert).not.toHaveBeenCalled();
    await expect(f.service.editCell(f.actor, operation(operationA, 0, 0, 'different'))).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OPERATION_ID_REUSED' }) });
    const otherActor = fixture({ membershipId: editorId, grantRole: 'EDITOR' });
    otherActor.operations.set(operationA, { spreadsheetId: sheetId, membershipId: ownerId, payloadHash, result });
    await expect(otherActor.service.editCell(otherActor.actor, request)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OPERATION_ID_REUSED' }) });
  });

  it('queues active collaborator change alerts, excludes the actor, groups edits, and does not enqueue an exact retry', async () => {
    const f = fixture();
    await f.service.share(f.actor, sheetId, [editorId, viewerId], 'EDITOR');
    f.tx.notificationJob.createMany.mockClear();
    const first = await f.service.editCell(f.actor, operation(operationA));
    const firstJobs = f.tx.notificationJob.createMany.mock.calls[0]![0].data;
    expect(firstJobs.map((job: { membershipId: string; kind: string }) => [job.membershipId, job.kind])).toEqual([[editorId, 'spreadsheet_changed'], [viewerId, 'spreadsheet_changed']]);
    expect(firstJobs.every((job: { spreadsheetId: string; eventKey: string }) => job.spreadsheetId === sheetId && job.eventKey.startsWith(`spreadsheet_changed:${sheetId}:`))).toBe(true);
    await expect(f.service.editCell(f.actor, operation(operationA))).resolves.toEqual(first);
    expect(f.tx.notificationJob.createMany).toHaveBeenCalledOnce();
    await f.service.editCell(f.actor, operation(operationB, 0, 1, 'another edit'));
    const secondJobs = f.tx.notificationJob.createMany.mock.calls[1]![0].data;
    expect(secondJobs.map((job: { eventKey: string }) => job.eventKey)).toEqual(firstJobs.map((job: { eventKey: string }) => job.eventKey));
  });

  it('does not allow owner replacement or removal through collaborator routes', async () => {
    const f = fixture();
    await expect(f.service.changeRole(f.actor, sheetId, ownerId, 'VIEWER')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(f.service.revoke(f.actor, sheetId, ownerId)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
