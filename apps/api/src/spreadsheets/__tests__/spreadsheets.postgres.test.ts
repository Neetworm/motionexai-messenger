import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { io as createSocket, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DEFAULT_NOTIFICATION_PREFERENCES, type Role } from '@motionexai/contracts';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { RbacService, type ActorContext } from '../../auth/rbac.service';
import { AuditService } from '../../auth/audit.service';
import { MembershipService } from '../../auth/membership.service';
import { SessionService } from '../../auth/session.service';
import { MessagingService } from '../../messaging/messaging.service';
import { RealtimeGateway } from '../../messaging/realtime.gateway';
import { NotificationsService } from '../../notifications/notifications.service';
import { SpreadsheetsService } from '../spreadsheets.service';

const databaseReady = canRunDatabaseTests(true);
const database = new PrismaService();
const rbac = new RbacService();
const service = new SpreadsheetsService(database, rbac, new AuditService(database));
const notifications = new NotificationsService(database, rbac);
let sessions: SessionService;
const suffix = randomUUID().replaceAll('-', '');
let tenantA = '';
let tenantB = '';
let ownerUser = '';
let editorUser = '';
let viewerUser = '';
let otherUser = '';
let ownerMembership = '';
let editorMembership = '';
let viewerMembership = '';
let otherMembership = '';
let ownerSession = '';
let editorSession = '';
let viewerSession = '';
let otherSession = '';
let ownerTokenValue = '';
let editorTokenValue = '';
let viewerTokenValue = '';
let otherTokenValue = '';

const actor = (userId: string, tenantId: string, membershipRole: Role): ActorContext => ({ userId, tenantId, role: membershipRole });
const ownerActor = () => actor(ownerUser, tenantA, 'owner' as Role);
const editorActor = () => actor(editorUser, tenantA, 'member' as Role);
const viewerActor = () => actor(viewerUser, tenantA, 'member' as Role);
const otherActor = () => actor(otherUser, tenantB, 'owner' as Role);

async function createIdentity(name: string, role: string, tenantId: string) {
  const user = await database.user.create({ data: { keycloakSub: `m26-${name}-${suffix}`, displayName: `M26 ${name}` } });
  const membership = await database.transactionWithTenant(tenantId, tx => tx.membership.create({ data: { tenantId, userId: user.id, role } }));
  const issued = await sessions.issueSession({ userId: user.id, keycloakSub: user.keycloakSub, tenantId });
  return { userId: user.id, membershipId: membership.id, sessionId: issued.session.id, token: issued.token };
}

async function waitForSocketEvent<T>(socket: Socket, name: string, timeoutMs = 5_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(name, handler); reject(new Error(`Timed out waiting for ${name}`)); }, timeoutMs);
    const handler = (event: T) => { clearTimeout(timer); resolve(event); };
    socket.on(name, handler);
  });
}

async function waitForCellEvent(socket: Socket, operationId: string, timeoutMs = 5_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('spreadsheet:event', handler); reject(new Error('Timed out waiting for cell update')); }, timeoutMs);
    const handler = (event: { type?: string; operationId?: string }) => {
      if (event?.type !== 'cell_updated' || event.operationId !== operationId) return;
      clearTimeout(timer); socket.off('spreadsheet:event', handler); resolve(event);
    };
    socket.on('spreadsheet:event', handler);
  });
}

async function waitForPermissionEvent(socket: Socket, membershipId: string, role: 'EDITOR' | 'VIEWER', timeoutMs = 5_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off('spreadsheet:event', handler); reject(new Error('Timed out waiting for permission update')); }, timeoutMs);
    const handler = (event: { type?: string; membershipId?: string; role?: string }) => {
      if (event?.type !== 'permission_changed' || event.membershipId !== membershipId || event.role !== role) return;
      clearTimeout(timer); socket.off('spreadsheet:event', handler); resolve(event);
    };
    socket.on('spreadsheet:event', handler);
  });
}

function socketAck(socket: Socket, event: string, body: unknown): Promise<{ ok: boolean; error?: string; revision?: number }> {
  return new Promise((resolve, reject) => {
    socket.timeout(5_000).emit(event, body, (error: Error | null, response?: { ok: boolean; error?: string; revision?: number }) => {
      if (error || !response) reject(error ?? new Error('Socket acknowledgement missing'));
      else resolve(response);
    });
  });
}

describe.skipIf(!databaseReady)('collaborative spreadsheets (isolated PostgreSQL)', () => {
  let http: ReturnType<typeof createServer>;
  let gateway: RealtimeGateway | undefined;
  const sockets: Socket[] = [];
  const documentIds: string[] = [];

  beforeAll(async () => {
    await database.$connect();
    await assertIsolatedTestDatabase(database);
    sessions = new SessionService(database, { session: { secret: 'm26-isolated-session-signing-key-2026', ttlSeconds: 3600 } } as never);
    const organizationA = await database.organization.create({ data: { name: `M26 workspace A ${suffix}`, slug: `m26-a-${suffix}` } });
    const organizationB = await database.organization.create({ data: { name: `M26 workspace B ${suffix}`, slug: `m26-b-${suffix}` } });
    tenantA = organizationA.id; tenantB = organizationB.id;
    const owner = await createIdentity('owner', 'owner', tenantA);
    const editor = await createIdentity('editor', 'member', tenantA);
    const viewer = await createIdentity('viewer', 'member', tenantA);
    const other = await createIdentity('other-tenant-owner', 'owner', tenantB);
    ownerUser = owner.userId; ownerMembership = owner.membershipId; ownerSession = owner.sessionId;
    editorUser = editor.userId; editorMembership = editor.membershipId; editorSession = editor.sessionId;
    viewerUser = viewer.userId; viewerMembership = viewer.membershipId; viewerSession = viewer.sessionId;
    otherUser = other.userId; otherMembership = other.membershipId; otherSession = other.sessionId;
    ownerTokenValue = owner.token; editorTokenValue = editor.token; viewerTokenValue = viewer.token;
    otherTokenValue = other.token;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    if (gateway) await gateway.close();
    if (databaseReady) {
      for (const tenantId of [tenantA, tenantB].filter(Boolean)) {
        try {
          await database.transactionWithTenant(tenantId, async tx => {
            await tx.spreadsheetDocument.deleteMany({ where: { tenantId, id: { in: documentIds } } });
            await tx.membership.deleteMany({ where: { tenantId, id: { in: [ownerMembership, editorMembership, viewerMembership, otherMembership] } } });
          });
        } catch { /* The isolated verification database is dropped by the runner. */ }
      }
      try {
        await database.session.updateMany({ where: { id: { in: [ownerSession, editorSession, viewerSession, otherSession] } }, data: { revokedAt: new Date() } });
      } catch { /* Session rows are confined to the isolated verification database. */ }
      await database.$disconnect();
    }
  });

  it('applies forced tenant RLS and persists owner/editor/viewer sharing, listings, snapshots and notifications', async () => {
    const rls = await database.transactionWithTenant(tenantA, tx => tx.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('spreadsheet_documents','spreadsheet_collaborators','spreadsheet_cells','spreadsheet_edit_operations','spreadsheet_outbox_events')
    `);
    expect(rls).toHaveLength(5);
    expect(rls.every(table => table.relrowsecurity && table.relforcerowsecurity)).toBe(true);

    const sheet = await service.create(ownerActor(), 'M26 durable sheet');
    documentIds.push(sheet.id);
    expect((await service.getSnapshot(ownerActor(), sheet.id)).document.role).toBe('OWNER');
    await service.share(ownerActor(), sheet.id, [editorMembership, viewerMembership], 'EDITOR');
    await service.changeRole(ownerActor(), sheet.id, viewerMembership, 'VIEWER');
    const editorList = await service.list(editorActor());
    const viewerList = await service.list(viewerActor());
    expect(editorList).toContainEqual(expect.objectContaining({ id: sheet.id, role: 'EDITOR' }));
    expect(viewerList).toContainEqual(expect.objectContaining({ id: sheet.id, role: 'VIEWER' }));
    expect(await service.listCollaborators(ownerActor(), sheet.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ membershipId: ownerMembership, role: 'OWNER' }),
      expect.objectContaining({ membershipId: editorMembership, role: 'EDITOR' }),
      expect.objectContaining({ membershipId: viewerMembership, role: 'VIEWER' }),
    ]));
    expect((await service.searchMembers(ownerActor(), 'M26 editor')).some(member => member.membershipId === editorMembership)).toBe(true);

    await notifications.processTenant(tenantA);
    const page = await notifications.list({ ...editorActor(), sessionId: editorSession });
    const firstShare = page.items.find(item => item.kind === 'spreadsheet_shared' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id);
    expect(firstShare).toBeDefined();
    await service.revoke(ownerActor(), sheet.id, editorMembership);
    await expect(notifications.read({ ...editorActor(), sessionId: editorSession }, firstShare!.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await notifications.list({ ...editorActor(), sessionId: editorSession })).items.some(item => item.kind === 'spreadsheet_shared' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id)).toBe(false);
    await service.share(ownerActor(), sheet.id, [editorMembership], 'EDITOR');
    await notifications.processTenant(tenantA);
    const reissued = (await notifications.list({ ...editorActor(), sessionId: editorSession })).items.find(item => item.kind === 'spreadsheet_shared' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id);
    expect(reissued).toBeDefined();
    expect(reissued!.id).not.toBe(firstShare!.id);
  });

  it('persists independent concurrent cells, clears without losing version, conflicts on stale writes, and deduplicates operation retries', async () => {
    const sheet = await service.create(ownerActor(), 'M26 editing sheet');
    documentIds.push(sheet.id);
    await service.share(ownerActor(), sheet.id, [editorMembership, viewerMembership], 'EDITOR');
    await service.changeRole(ownerActor(), sheet.id, viewerMembership, 'VIEWER');
    const cellA = { operationId: randomUUID(), spreadsheetId: sheet.id, row: 0, column: 0, input: 'text', expectedCellVersion: 0 };
    const cellB = { operationId: randomUUID(), spreadsheetId: sheet.id, row: 0, column: 1, input: '42', expectedCellVersion: 0 };
    const [savedA, savedB] = await Promise.all([service.editCell(editorActor(), cellA), service.editCell(ownerActor(), cellB)]);
    expect(savedA.cell.version).toBe(1); expect(savedB.cell.version).toBe(1);
    expect(new Set([savedA.revision, savedB.revision])).toEqual(new Set([1, 2]));
    await expect(service.editCell(editorActor(), cellA)).resolves.toEqual(savedA);
    await expect(service.editCell(ownerActor(), cellA)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OPERATION_ID_REUSED' }) });
    await expect(service.editCell(editorActor(), { ...cellA, input: 'different' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OPERATION_ID_REUSED' }) });
    await expect(service.editCell(ownerActor(), { ...cellA, operationId: randomUUID(), input: 'stale', expectedCellVersion: 0 })).rejects.toBeInstanceOf(ConflictException);
    const clear = await service.editCell(editorActor(), { ...cellA, operationId: randomUUID(), input: '', expectedCellVersion: 1 });
    expect(clear.cell).toMatchObject({ input: '', version: 2 });
    const snapshot = await service.getSnapshot(viewerActor(), sheet.id);
    expect(snapshot.cells).toEqual(expect.arrayContaining([expect.objectContaining({ row: 0, column: 0, input: '', version: 2 })]));
    await expect(service.editCell(viewerActor(), { ...cellB, operationId: randomUUID(), input: 'blocked', expectedCellVersion: 0 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies cross-tenant reads and sharing, rejects suspended members, and protects the sole owner', async () => {
    const sheetA = await service.create(ownerActor(), 'Tenant A only');
    const sheetB = await service.create(otherActor(), 'Tenant B only');
    documentIds.push(sheetA.id, sheetB.id);
    await expect(service.getSnapshot(ownerActor(), sheetB.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.share(ownerActor(), sheetA.id, [otherMembership], 'EDITOR')).rejects.toThrow(/unavailable/);
    await expect(service.changeRole(ownerActor(), sheetA.id, ownerMembership, 'VIEWER')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.revoke(ownerActor(), sheetA.id, ownerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await service.share(ownerActor(), sheetA.id, [viewerMembership], 'VIEWER');
    await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: viewerMembership }, data: { status: 'suspended' } }));
    await expect(service.getSnapshot(viewerActor(), sheetA.id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.share(ownerActor(), sheetA.id, [viewerMembership], 'EDITOR')).rejects.toThrow(/unavailable/);
    await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: viewerMembership }, data: { status: 'active' } }));
  });

  it('honors spreadsheet-share notification preferences', async () => {
    await notifications.updatePreferences({ ...editorActor(), sessionId: editorSession }, { ...DEFAULT_NOTIFICATION_PREFERENCES, spreadsheetShares: false });
    const sheet = await service.create(ownerActor(), 'M26 notification preference');
    documentIds.push(sheet.id);
    await service.share(ownerActor(), sheet.id, [editorMembership], 'VIEWER');
    await notifications.processTenant(tenantA);
    const page = await notifications.list({ ...editorActor(), sessionId: editorSession });
    expect(page.items.some(item => item.kind === 'spreadsheet_shared' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id)).toBe(false);
    await notifications.updatePreferences({ ...editorActor(), sessionId: editorSession }, DEFAULT_NOTIFICATION_PREFERENCES);
  });

  it('notifies active collaborators on edits with preference checks, per-window deduplication, self exclusion, and live access filtering', async () => {
    const sheet = await service.create(ownerActor(), 'M26 change notifications');
    documentIds.push(sheet.id);
    await service.share(ownerActor(), sheet.id, [editorMembership, viewerMembership], 'EDITOR');
    await notifications.processTenant(tenantA); // drain the separate share alerts
    await notifications.updatePreferences({ ...viewerActor(), sessionId: viewerSession }, { ...DEFAULT_NOTIFICATION_PREFERENCES, spreadsheetChanges: false });

    const editorEdit = { operationId: randomUUID(), spreadsheetId: sheet.id, row: 2, column: 3, input: 'editor change', expectedCellVersion: 0 };
    const editorResult = await service.editCell(editorActor(), editorEdit);
    await expect(service.editCell(editorActor(), editorEdit)).resolves.toEqual(editorResult);
    await service.editCell(editorActor(), { ...editorEdit, operationId: randomUUID(), column: 4, input: 'grouped change' });
    await notifications.processTenant(tenantA);

    let jobs = await database.transactionWithTenant(tenantA, tx => tx.notificationJob.findMany({ where: { tenantId: tenantA, spreadsheetId: sheet.id, kind: 'spreadsheet_changed' }, select: { membershipId: true, eventKey: true, state: true } }));
    expect(jobs).toHaveLength(2); // unique recipient/window key groups multiple edits and retries
    expect(jobs.map(job => job.membershipId).sort()).toEqual([ownerMembership, viewerMembership].sort()); // actor editor excluded
    expect(jobs.map(job => job.state).sort()).toEqual(['ready', 'suppressed']);
    expect((await notifications.list({ ...ownerActor(), sessionId: ownerSession })).items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'spreadsheet_changed', target: { type: 'spreadsheet', spreadsheetId: sheet.id } })]));
    expect((await notifications.list({ ...editorActor(), sessionId: editorSession })).items.some(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id)).toBe(false);
    expect((await notifications.list({ ...viewerActor(), sessionId: viewerSession })).items.some(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id)).toBe(false);
    expect((await notifications.list({ ...otherActor(), sessionId: otherSession })).items.some(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === sheet.id)).toBe(false);

    await notifications.updatePreferences({ ...viewerActor(), sessionId: viewerSession }, DEFAULT_NOTIFICATION_PREFERENCES);
    const secondSheet = await service.create(ownerActor(), 'M26 authorized notification target');
    documentIds.push(secondSheet.id);
    await service.share(ownerActor(), secondSheet.id, [editorMembership, viewerMembership], 'VIEWER');
    await notifications.processTenant(tenantA);
    await service.editCell(ownerActor(), { operationId: randomUUID(), spreadsheetId: secondSheet.id, row: 0, column: 0, input: 'owner change', expectedCellVersion: 0 });
    await notifications.processTenant(tenantA);
    const editorPage = await notifications.list({ ...editorActor(), sessionId: editorSession });
    const editorAlert = editorPage.items.find(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === secondSheet.id);
    expect(editorAlert?.target).toEqual({ type: 'spreadsheet', spreadsheetId: secondSheet.id });
    expect((await notifications.list({ ...viewerActor(), sessionId: viewerSession })).items.some(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === secondSheet.id)).toBe(true);
    await service.revoke(ownerActor(), secondSheet.id, editorMembership);
    expect((await notifications.list({ ...editorActor(), sessionId: editorSession })).items.some(item => item.kind === 'spreadsheet_changed' && item.target.type === 'spreadsheet' && item.target.spreadsheetId === secondSheet.id)).toBe(false);
    await expect(notifications.read({ ...editorActor(), sessionId: editorSession }, editorAlert!.id)).rejects.toBeInstanceOf(NotFoundException);

    const suspensionSheet = await service.create(ownerActor(), 'M26 suspended notification recipient');
    documentIds.push(suspensionSheet.id);
    await service.share(ownerActor(), suspensionSheet.id, [viewerMembership], 'VIEWER');
    await notifications.processTenant(tenantA);
    await service.editCell(ownerActor(), { operationId: randomUUID(), spreadsheetId: suspensionSheet.id, row: 0, column: 0, input: 'pending for viewer', expectedCellVersion: 0 });
    await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: viewerMembership }, data: { status: 'suspended' } }));
    try {
      await notifications.processTenant(tenantA);
      const suspendedJobs = await database.transactionWithTenant(tenantA, tx => tx.notificationJob.findMany({ where: { tenantId: tenantA, spreadsheetId: suspensionSheet.id, kind: 'spreadsheet_changed' }, select: { state: true } }));
      expect(suspendedJobs).toEqual([{ state: 'suppressed' }]);
    } finally {
      await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: viewerMembership }, data: { status: 'active' } }));
    }
  });

  it('denies unauthorized realtime subscriptions and sends no cell content after revocation commits', async () => {
    const sheet = await service.create(ownerActor(), 'M26 realtime sheet');
    documentIds.push(sheet.id);
    const memberships = new MembershipService(database);
    const ownerToken = ownerTokenValue;
    const ownerValidated = await sessions.validate(ownerToken);
    expect(ownerValidated.session.currentTenantId).toBe(tenantA);
    expect(await memberships.verifyActiveMembership(ownerUser, tenantA)).toMatchObject({ id: ownerMembership, status: 'active' });
    http = createServer();
    gateway = new RealtimeGateway(http, sessions, memberships, database, new MessagingService(database, rbac), undefined, service);
    clearInterval((gateway as unknown as { timer: NodeJS.Timeout; accessTimer: NodeJS.Timeout }).timer);
    clearInterval((gateway as unknown as { timer: NodeJS.Timeout; accessTimer: NodeJS.Timeout }).accessTimer);
    await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Realtime test server did not bind');
    const url = `http://127.0.0.1:${address.port}`;
    const connect = async (token: string) => {
      const socket = createSocket(url, { auth: { token }, transports: ['websocket'], reconnection: false });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('connect_error', reject); });
      return socket;
    };
    const ownerSocket = await connect(ownerToken);
    const viewerSocket = await connect(viewerTokenValue);
    const denied = await socketAck(viewerSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id });
    expect(denied).toMatchObject({ ok: false, error: 'not_found' });
    expect((await socketAck(ownerSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
    await service.share(ownerActor(), sheet.id, [editorMembership], 'EDITOR');
    const editorSocket = await connect(editorTokenValue);
    expect((await socketAck(editorSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
    let editorCellEvents = 0;
    editorSocket.on('spreadsheet:event', (event: { type?: string }) => { if (event?.type === 'cell_updated') editorCellEvents += 1; });
    let accessRevocations = 0;
    editorSocket.on('spreadsheet:access_revoked', () => { accessRevocations++; });
    const permission = waitForPermissionEvent(editorSocket, editorMembership, 'EDITOR');
    await service.revoke(ownerActor(), sheet.id, editorMembership);
    await service.share(ownerActor(), sheet.id, [editorMembership], 'EDITOR');
    await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
    await expect(permission).resolves.toMatchObject({ type: 'permission_changed', membershipId: editorMembership, role: 'EDITOR' });
    expect(accessRevocations).toBe(0); // queued revoke was superseded by the current grant

    const downgraded = waitForPermissionEvent(editorSocket, editorMembership, 'VIEWER');
    await service.changeRole(ownerActor(), sheet.id, editorMembership, 'VIEWER');
    await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
    await expect(downgraded).resolves.toMatchObject({ role: 'VIEWER' });
    await expect(service.editCell(editorActor(), { operationId: randomUUID(), spreadsheetId: sheet.id, row: 1, column: 1, input: 'blocked viewer write', expectedCellVersion: 0 })).rejects.toBeInstanceOf(ForbiddenException);

    await service.changeRole(ownerActor(), sheet.id, editorMembership, 'EDITOR');
    await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
    const revoked = waitForSocketEvent<{ spreadsheetId: string }>(editorSocket, 'spreadsheet:access_revoked');
    await service.revoke(ownerActor(), sheet.id, editorMembership);
    await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
    await expect(revoked).resolves.toEqual({ spreadsheetId: sheet.id });
    const operationId = randomUUID();
    const ownerCellEvent = waitForCellEvent(ownerSocket, operationId);
    await service.editCell(ownerActor(), { operationId, spreadsheetId: sheet.id, row: 2, column: 1, input: 'after revoke', expectedCellVersion: 0 });
    await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
    const ownerEvent = await ownerCellEvent;
    expect(ownerEvent).toMatchObject({ type: 'cell_updated', spreadsheetId: sheet.id, operationId });
    expect(editorCellEvents).toBe(0);

    await service.share(ownerActor(), sheet.id, [editorMembership], 'EDITOR');
    const suspendedSocket = await connect(editorTokenValue);
    expect((await socketAck(suspendedSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
    const suspendedNotice = waitForSocketEvent<{ spreadsheetId: string }>(suspendedSocket, 'spreadsheet:access_revoked');
    await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: editorMembership }, data: { status: 'suspended' } }));
    await (gateway as unknown as { recheckConnections(): Promise<void> }).recheckConnections();
    await expect(suspendedNotice).resolves.toEqual({ spreadsheetId: sheet.id });

    await database.transactionWithTenant(tenantA, tx => tx.membership.update({ where: { id: editorMembership }, data: { status: 'active' } }));
    const terminatedSocket = await connect(editorTokenValue);
    expect((await socketAck(terminatedSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
    let falseRevocations = 0;
    terminatedSocket.on('spreadsheet:access_revoked', () => { falseRevocations++; });
    const replacement = await sessions.issueSession({ userId: editorUser, keycloakSub: `m26-editor-${suffix}`, tenantId: tenantA });
    await sessions.revoke(editorTokenValue);
    await (gateway as unknown as { recheckConnections(): Promise<void> }).recheckConnections();
    expect(terminatedSocket.connected).toBe(false);
    expect(falseRevocations).toBe(0);
    const renewedSocket = await connect(replacement.token);
    expect((await socketAck(renewedSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
  }, 30_000);

  it('keeps owner and editor collaboration stable through repeated application-session renewal', async () => {
    if (!gateway || !http) throw new Error('Realtime gateway fixture is unavailable');
    const sheet = await service.create(ownerActor(), 'M26 session renewal recovery');
    documentIds.push(sheet.id);
    await service.share(ownerActor(), sheet.id, [editorMembership], 'EDITOR');
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Realtime test server did not bind');
    const url = `http://127.0.0.1:${address.port}`;
    const connect = async (token: string) => {
      const socket = createSocket(url, { auth: { token }, transports: ['websocket'], reconnection: false });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
      return socket;
    };
    let ownerToken = ownerTokenValue;
    let editorToken = (await sessions.issueSession({ userId: editorUser, keycloakSub: `m26-editor-${suffix}`, tenantId: tenantA })).token;
    let ownerSocket = await connect(ownerToken);
    let editorSocket = await connect(editorToken);
    let falseRevocations = 0;
    for (const socket of [ownerSocket, editorSocket]) socket.on('spreadsheet:access_revoked', () => { falseRevocations++; });
    expect((await socketAck(ownerSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
    expect((await socketAck(editorSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);

    for (let cycle = 0; cycle < 3; cycle++) {
      const nextOwner = await sessions.issueSession({ userId: ownerUser, keycloakSub: `m26-owner-${suffix}`, tenantId: tenantA });
      const nextEditor = await sessions.issueSession({ userId: editorUser, keycloakSub: `m26-editor-${suffix}`, tenantId: tenantA });
      const ownerDisconnect = waitForSocketEvent<string>(ownerSocket, 'disconnect');
      const editorDisconnect = waitForSocketEvent<string>(editorSocket, 'disconnect');
      await Promise.all([sessions.revoke(ownerToken), sessions.revoke(editorToken)]);
      await (gateway as unknown as { recheckConnections(): Promise<void> }).recheckConnections();
      await Promise.all([ownerDisconnect, editorDisconnect]);
      expect(ownerSocket.connected).toBe(false);
      expect(editorSocket.connected).toBe(false);
      expect(falseRevocations).toBe(0);

      ownerToken = nextOwner.token;
      editorToken = nextEditor.token;
      ownerSocket = await connect(ownerToken);
      editorSocket = await connect(editorToken);
      for (const socket of [ownerSocket, editorSocket]) socket.on('spreadsheet:access_revoked', () => { falseRevocations++; });
      expect((await socketAck(ownerSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);
      expect((await socketAck(editorSocket, 'spreadsheet:subscribe', { spreadsheetId: sheet.id })).ok).toBe(true);

      const operationId = randomUUID();
      const edit = waitForCellEvent(editorSocket, operationId);
      await service.editCell(ownerActor(), { operationId, spreadsheetId: sheet.id, row: cycle, column: 0, input: `renewal ${cycle}`, expectedCellVersion: 0 });
      await (gateway as unknown as { dispatchSpreadsheetEvents(tenantId: string): Promise<void> }).dispatchSpreadsheetEvents(tenantA);
      await expect(edit).resolves.toMatchObject({ type: 'cell_updated', spreadsheetId: sheet.id, operationId });
      expect(falseRevocations).toBe(0);
    }
  }, 45_000);
});
