import { randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createServer, type Server as HttpServer } from 'node:http';
import { PrismaClient, type Prisma } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import type { ExecutionContext } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../../auth/session.service';
import { WorkspaceService } from '../../auth/workspace.service';
import { MembershipService } from '../../auth/membership.service';
import { RbacService, type ActorContext } from '../../auth/rbac.service';
import { AuditService } from '../../auth/audit.service';
import { ChannelService } from '../../auth/channel.service';
import { MessagingService } from '../messaging.service';
import { MessagingController } from '../messaging.controller';
import { RealtimeGateway } from '../realtime.gateway';
import { NotificationsService } from '../../notifications/notifications.service';
import { TenantGuard } from '../../auth/tenant-guard';
import { NotFoundException } from '@nestjs/common';
import type { AuthedRequest } from '../../auth/tenant-guard';
import { Roles } from '@motionexai/contracts';

const hasDb = canRunDatabaseTests(true);
const waitForMatch = <T>(socket: ClientSocket, event: string, matches: (value: T) => boolean, timeoutMs = 8_000): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`Timed out waiting for matching ${event}`)); }, timeoutMs);
  const handler = (value: T) => { if (matches(value)) { clearTimeout(timer); socket.off(event, handler); resolve(value); } };
  socket.on(event, handler);
});
const ack = <T>(socket: ClientSocket, event: string, input: unknown): Promise<T> => new Promise((resolve, reject) => {
  socket.timeout(5_000).emit(event, input, (error: Error | null, value: T) => error ? reject(error) : resolve(value));
});
const connectSocket = (socket: ClientSocket): Promise<void> => new Promise((resolve, reject) => {
  const timer=setTimeout(()=>reject(new Error('Socket connection timed out')),8_000);
  socket.once('connect',()=>{clearTimeout(timer);resolve();});
  socket.once('connect_error',error=>{clearTimeout(timer);reject(error);});
  socket.connect();
});
describe.skipIf(!hasDb)('O-08 messaging PostgreSQL and Socket.IO acceptance', () => {
  const fixture = randomUUID();
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  const sessionIds: string[] = [];
  let db: PrismaService;
  let migration: PrismaClient;
  let sessions: SessionService;
  let service: MessagingService;
  let gateway: RealtimeGateway | undefined;
  let rbac: RbacService;
  let guard: TenantGuard;
  let http: HttpServer;
  let apiHttp: HttpServer;
  let owner: ActorContext;
  let member: ActorContext;
  let foreign: ActorContext;
  let ownerMembership: string;
  let memberMembership: string;
  let ownerForeignMembership: string;
  let directId: string;
  let generalChannelId: string;
  let privateChannelId: string;
  let ownerToken: string;
  let memberToken: string;
  let foreignToken: string;
  let port: number;
  let apiPort: number;
  const queryDurations:Record<string,number[]>={message:[],outbox:[],notification:[],conditionalAccess:[],membership:[]};

  async function user(label: string) {
    const row = await db.user.create({ data: {
      keycloakSub: `o08-${fixture}-${label}`,
      displayName: `${label} ${fixture.slice(0, 8)}`,
      email: `${fixture}-${label}@example.test`,
      emailVerified: true,
    } });
    userIds.push(row.id);
    return row;
  }

  async function createWorkspace(label: string, identity: { id: string; keycloakSub: string }) {
    const issued = await sessions.issueSession({ userId: identity.id, keycloakSub: identity.keycloakSub });
    sessionIds.push(issued.session.id);
    const created = await new WorkspaceService(db, sessions).createWorkspace(issued.token, `O08 ${fixture} ${label}`);
    tenantIds.push(created.organization.tenantId);
    const bound = await sessions.bindTenant(issued.token, created.organization.tenantId);
    return { tenantId: created.organization.tenantId, token: bound.token };
  }

  beforeAll(async () => {
    db = new PrismaService({log:[{emit:'event',level:'query'}]});
    (db as unknown as {$on:(event:'query',listener:(event:{query:string;duration:number})=>void)=>void}).$on('query',event=>{
      const sql=event.query.toLowerCase();let bucket:string|undefined;
      if(sql.includes('message_outbox'))bucket='outbox';
      else if(sql.includes('notification_jobs'))bucket='notification';
      else if(sql.includes('access_session_observations')||sql.includes('access_policies'))bucket='conditionalAccess';
      else if(sql.includes('memberships')||sql.includes('organizations'))bucket='membership';
      else if(sql.includes('messages')||sql.includes('conversations'))bucket='message';
      if(bucket)queryDurations[bucket]!.push(event.duration);
    });
    await db.$connect();
    migration = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL! });
    await migration.$connect();
    await assertIsolatedTestDatabase(db, migration);
    const config = { session: { secret: randomBytes(32).toString('hex'), ttlSeconds: 3600 } } as unknown as ConfigService;
    sessions = new SessionService(db, config);
    rbac = new RbacService();
    service = new MessagingService(db, rbac);
    const audit = new AuditService(db);
    const channels = new ChannelService(db, rbac, audit);

    const ownerUser = await user('owner');
    const memberUser = await user('member');
    const foreignUser = await user('foreign');
    const ownerWorkspace = await createWorkspace('local', ownerUser);
    ownerToken = ownerWorkspace.token;
    const foreignWorkspace = await createWorkspace('foreign', foreignUser);
    foreignToken = foreignWorkspace.token;
    owner = { userId: ownerUser.id, tenantId: ownerWorkspace.tenantId, role: Roles.Owner };
    foreign = { userId: foreignUser.id, tenantId: foreignWorkspace.tenantId, role: Roles.Owner };
    ownerForeignMembership = (await db.transactionWithTenant(foreign.tenantId, tx => tx.membership.create({ data: { tenantId: foreign.tenantId, userId: ownerUser.id, role: Roles.Member } }))).id;
    const membership = await db.transactionWithTenant(owner.tenantId, tx => tx.membership.create({ data: { tenantId: owner.tenantId, userId: memberUser.id, role: Roles.Member } }));
    memberMembership = membership.id;
    member = { userId: memberUser.id, tenantId: owner.tenantId, role: Roles.Member };
    const issuedMember = await sessions.issueSession({ userId: memberUser.id, keycloakSub: memberUser.keycloakSub, tenantId: owner.tenantId });
    memberToken = issuedMember.token;
    sessionIds.push(issuedMember.session.id);
    const direct = await service.direct(owner, memberMembership);
    directId = direct.id;
    const currentOwner = await db.transactionWithTenant(owner.tenantId, tx => rbac.currentActor(tx, owner));
    ownerMembership = currentOwner.membershipId;
    const general = await db.transactionWithTenant(owner.tenantId, tx => tx.channel.findFirstOrThrow({ where: { tenantId: owner.tenantId, isDefault: true } }));
    generalChannelId = general.id;
    const privateChannel = await channels.create(owner, `private-${fixture.slice(0, 8)}`, null, 'private', null, null);
    privateChannelId = privateChannel.channelId;
    guard = new TenantGuard(sessions, new MembershipService(db), db);
    const controller = new MessagingController(service);
    apiHttp = createServer((incoming, response) => {
      const request = incoming as AuthedRequest;
      const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
      void guard.canActivate(context).then(async () => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (request.method === 'GET' && url.pathname === '/v1/messaging/conversations') return controller.list(request);
        if (request.method === 'POST' && url.pathname === '/v1/messaging/mark-all-read') return controller.markAllRead(request);
        if (request.method === 'GET' && url.pathname === '/v1/messaging/unread-counts') return controller.unread(request);
        const detail = /^\/v1\/messaging\/conversations\/([^/]+)$/.exec(url.pathname);
        if (request.method === 'GET' && detail) return controller.get(request, detail[1]!);
        const send = /^\/v1\/messaging\/conversations\/([^/]+)\/messages$/.exec(url.pathname);
        if (request.method === 'POST' && send) {
          let raw='';for await(const chunk of incoming)raw+=chunk;
          return controller.send(request,send[1]!,JSON.parse(raw));
        }
        throw new NotFoundException('Route not found');
      }).then(value => {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify(value));
      }).catch(error => {
        const getStatus = (error as { getStatus?: () => number })?.getStatus;
        const status = typeof getStatus === 'function' ? getStatus.call(error) : 500;
        response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ statusCode: status, message: status >= 500 ? 'Internal server error' : (error as Error).message }));
      });
    });
    apiHttp.listen(0, '127.0.0.1');
    if (!apiHttp.listening) await new Promise<void>(resolve => apiHttp.once('listening', resolve));
    apiPort = (apiHttp.address() as { port: number }).port;
  });

  afterAll(async () => {
    if (db && migration) await assertIsolatedTestDatabase(db, migration);
    if (gateway) await gateway.close();
    if (http?.listening) await new Promise<void>(resolve => http.close(() => resolve()));
    if (apiHttp?.listening) await new Promise<void>(resolve => apiHttp.close(() => resolve()));
    if (migration) {
      try {
        for (const tenantId of tenantIds) await migration.$transaction(async tx => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
          await tx.notificationJob.deleteMany({where:{tenantId}});
          await tx.accessSessionObservation.deleteMany({where:{tenantId}});
          await tx.$executeRaw`DELETE FROM message_outbox WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM message_receipts WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM messages WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM conversations WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM channel_members WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM channels WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM audit_events WHERE tenant_id = ${tenantId}::uuid`;
          await tx.$executeRaw`DELETE FROM memberships WHERE tenant_id = ${tenantId}::uuid`;
          await tx.organization.deleteMany({ where: { id: tenantId } });
        });
        if (sessionIds.length) await migration.session.deleteMany({ where: { id: { in: sessionIds } } });
        if (userIds.length) await migration.user.deleteMany({ where: { id: { in: userIds } } });
      } finally { await migration.$disconnect(); }
    }
    if (db) await db.$disconnect();
  }, 30_000);

  it('persists direct and General-channel messages, authorizes tenant access and hides private conversations', async () => {
    const directMessage = await service.send(owner, directId, randomUUID(), 'direct persistence');
    expect(directMessage.sequence).toBe('1');
    const foreignDirect = await service.direct(foreign, ownerForeignMembership);
    await service.send(foreign, foreignDirect.id, randomUUID(), 'foreign tenant fixture');
    await expect(service.get(owner, foreignDirect.id)).rejects.toMatchObject({ status: 404 });
    const foreignRows = await db.transactionWithTenant(owner.tenantId, tx => tx.message.findMany({ where: { tenantId: owner.tenantId, conversationId: foreignDirect.id } }));
    expect(foreignRows).toHaveLength(0);
    const channelConversation = await service.channel(owner, generalChannelId);
    const concurrent = await Promise.all(Array.from({ length: 5 }, () => service.direct(owner, memberMembership)));
    expect(new Set(concurrent.map(conversation => conversation.id)).size).toBe(1);
    const channelMessage = await service.send(member, channelConversation.id, randomUUID(), 'general persistence');
    expect(channelMessage.sequence).toBe('1');
    await expect(service.get(foreign, directId)).rejects.toMatchObject({ status: 404 });
    await expect(service.channel(member, privateChannelId)).rejects.toMatchObject({ status: 404 });
    await expect(service.get(member, (await service.channel(owner, privateChannelId)).id)).rejects.toMatchObject({ status: 404 });
    const memberList = await service.list(member);
    expect(memberList.some(conversation => conversation.id === directId)).toBe(true);
    expect(memberList.some(conversation => conversation.id === channelConversation.id)).toBe(true);
    expect(memberList.some(conversation => conversation.channelId === privateChannelId)).toBe(false);
    const counts = await db.transactionWithTenant(owner.tenantId, async tx => ({
      messages: await tx.message.count({ where: { tenantId: owner.tenantId } }),
      outbox: await tx.outboxEvent.count({ where: { tenantId: owner.tenantId } }),
    }));
    expect(counts).toEqual({ messages: 2, outbox: 2 });
  }, 30_000);

  it('serves authenticated conversation lists and refresh requests through REST without hiding server errors', async () => {
    const base = `http://127.0.0.1:${apiPort}/v1/messaging`;
    const list = await fetch(`${base}/conversations`, { headers: { authorization: `Bearer ${memberToken}` } });
    expect(list.status).toBe(200);
    const visible = await list.json() as Array<{ id: string; channelId: string | null }>;
    expect(visible.some(conversation => conversation.id === directId)).toBe(true);
    expect(visible.some(conversation => conversation.channelId === privateChannelId)).toBe(false);
    const unauthorized = await fetch(`${base}/conversations/${directId}`, { headers: { authorization: `Bearer ${foreignToken}` } });
    expect(unauthorized.status).toBe(404);
    const noSession = await fetch(`${base}/conversations`);
    expect(noSession.status).toBe(401);
    const marked = await fetch(`${base}/mark-all-read`, { method: 'POST', headers: { authorization: `Bearer ${memberToken}` } });
    expect(marked.status).toBe(200);
    expect((await marked.json() as { cursors: unknown[] }).cursors).toBeInstanceOf(Array);
    const refreshes = await Promise.all(Array.from({ length: 3 }, () => Promise.all([
      fetch(`${base}/conversations`, { headers: { authorization: `Bearer ${memberToken}` } }),
      fetch(`${base}/unread-counts`, { headers: { authorization: `Bearer ${memberToken}` } }),
    ])));
    expect(refreshes.flat().map(response => response.status)).toEqual(Array(6).fill(200));
  });

  it('prevents duplicate messages and allocates concurrent sequences durably', async () => {
    const retryId = randomUUID();
    const retries = await Promise.all(Array.from({ length: 5 }, () => service.send(owner, directId, retryId, 'retry once')));
    expect(new Set(retries.map(message => message.id)).size).toBe(1);
    const parallel = await Promise.all(Array.from({ length: 8 }, (_, i) => service.send(owner, directId, randomUUID(), `parallel ${i}`)));
    const sequences = parallel.map(item => Number(item.sequence)).sort((a, b) => a - b);
    expect(sequences).toEqual(Array.from({ length: 8 }, (_, i) => i + 3));
    await expect(service.send(owner, directId, retryId, 'different body')).rejects.toMatchObject({ status: 409 });
    const persisted = await db.transactionWithTenant(owner.tenantId, async tx => ({
      count: await tx.message.count({ where: { tenantId: owner.tenantId, senderMembershipId: ownerMembership, clientMessageId: retryId } }),
      outbox: await tx.outboxEvent.count({ where: { tenantId: owner.tenantId } }),
    }));
    expect(persisted.count).toBe(1);
    expect(persisted.outbox).toBe(await db.transactionWithTenant(owner.tenantId, tx => tx.message.count({ where: { tenantId: owner.tenantId } })));
  });

  it('rolls back a persisted message and sequence when the outbox insert fails', async () => {
    const before = await service.get(owner, directId);
    const failingDb = {
      transactionWithTenant: (tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        db.transactionWithTenant(tenantId, tx => {
          const failingTx = new Proxy(tx, { get(target, property, receiver) {
            if (property === 'outboxEvent') return new Proxy(target.outboxEvent, { get(model, method, modelReceiver) {
              if (method === 'create') return async () => { throw new Error('forced outbox insert failure'); };
              return Reflect.get(model, method, modelReceiver);
            } });
            return Reflect.get(target, property, receiver);
          } });
          return work(failingTx);
        }),
    } as unknown as PrismaService;
    const failingService = new MessagingService(failingDb, new RbacService());
    const key = randomUUID();
    await expect(failingService.send(owner, directId, key, 'must roll back')).rejects.toThrow('forced outbox insert failure');
    expect((await service.get(owner, directId)).lastSequence).toBe(before.lastSequence);
    const persisted = await db.transactionWithTenant(owner.tenantId, tx => tx.message.count({ where: { tenantId: owner.tenantId, senderMembershipId: ownerMembership, clientMessageId: key } }));
    expect(persisted).toBe(0);
  });

  it('keeps receipt cursors monotonic and unread excludes own messages but counts later arrivals', async () => {
    const before = await service.get(member, directId);
    await service.receipt(member, directId, 'read', before.lastSequence);
    const first = await service.send(owner, directId, randomUUID(), 'incoming');
    await service.send(member, directId, randomUUID(), 'own message');
    expect((await service.unread(member)).find(row => row.conversationId === directId)?.count).toBe(1);
    await service.receipt(member, directId, 'read', first.sequence);
    expect((await service.unread(member)).find(row => row.conversationId === directId)?.count).toBe(0);
    const later = await service.send(owner, directId, randomUUID(), 'new incoming');
    expect((await service.unread(member)).find(row => row.conversationId === directId)?.count).toBe(1);
    await Promise.all([
      service.receipt(member, directId, 'read', later.sequence),
      service.receipt(member, directId, 'delivered', first.sequence),
    ]);
    const cursor = await db.transactionWithTenant(owner.tenantId, tx => tx.messageReceipt.findUniqueOrThrow({ where: { tenantId_conversationId_membershipId: { tenantId: owner.tenantId, conversationId: directId, membershipId: memberMembership } } }));
    expect(cursor.lastReadSequence).toBe(BigInt(later.sequence));
    expect(cursor.lastDeliveredSequence).toBeGreaterThanOrEqual(cursor.lastReadSequence);
  });

  it('marks authorized direct and channel conversations read at a monotonic snapshot', async () => {
    const channel = await service.channel(owner, generalChannelId);
    const directBefore = (await service.get(owner, directId)).lastSequence;
    const channelBefore = (await service.get(owner, channel.id)).lastSequence;
    await service.send(owner, directId, randomUUID(), 'bulk read direct snapshot');
    await service.send(owner, channel.id, randomUUID(), 'bulk read channel snapshot');
    const result = await service.markAllRead(member);
    expect(result.cursors.find(row => row.conversationId === directId)?.lastReadSequence).toBe((BigInt(directBefore) + 1n).toString());
    expect(result.cursors.find(row => row.conversationId === channel.id)?.lastReadSequence).toBe((BigInt(channelBefore) + 1n).toString());
    expect(result.cursors.some(row => row.conversationId === privateChannelId)).toBe(false);
    await service.send(owner, directId, randomUUID(), 'arrived after bulk snapshot');
    await service.send(owner, channel.id, randomUUID(), 'arrived after channel snapshot');
    const unread = await service.unread(member);
    expect(unread.find(row => row.conversationId === directId)?.count).toBe(1);
    expect(unread.find(row => row.conversationId === channel.id)?.count).toBe(1);
  });

  it('delivers persisted messages between two authenticated Socket.IO clients and recovers history', async () => {
    http = createServer();
    gateway = new RealtimeGateway(http, sessions, new MembershipService(db), db, service);
    http.listen(0, '127.0.0.1');
    if (!http.listening) await new Promise<void>(resolve => http.once('listening', resolve));
    port = (http.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;
    const sender = connect(url, { autoConnect: false, auth: { token: ownerToken }, transports: ['websocket'], reconnection: false });
    const receiver = connect(url, { autoConnect: false, auth: { token: memberToken }, transports: ['websocket'], reconnection: false });
    const receiver2 = connect(url, { autoConnect: false, auth: { token: memberToken }, transports: ['websocket'], reconnection: false });
    try {
      await connectSocket(sender);
      const online = waitForMatch<{membershipId:string;state:string}>(sender,'presence:changed',event=>event.membershipId===memberMembership&&event.state==='online');
      await connectSocket(receiver);
      await online;
      let memberOnlineEvents=1;
      const presenceCounter=(event:{membershipId:string;state:string})=>{if(event.membershipId===memberMembership&&event.state==='online')memberOnlineEvents++;};
      sender.on('presence:changed',presenceCounter);
      await connectSocket(receiver2);
      await new Promise(resolve=>setTimeout(resolve,250));
      expect(memberOnlineEvents).toBe(1);
      receiver.disconnect();
      await new Promise(resolve=>setTimeout(resolve,250));
      expect(memberOnlineEvents).toBe(1);
      expect((await ack<{ ok: boolean }>(sender, 'conversation:subscribe', { conversationId: directId })).ok).toBe(true);
      expect((await ack<{ ok: boolean }>(receiver2, 'conversation:subscribe', { conversationId: directId })).ok).toBe(true);
      const delivered = waitForMatch<{ type: string; message: { id: string; content: string; sequence: string } }>(receiver2, 'message:created', event=>event.message.content==='socket persistence');
      const sent = await ack<{ ok: boolean; message: { id: string; content: string; sequence: string } }>(sender, 'message:send', { conversationId: directId, clientMessageId: randomUUID(), content: 'socket persistence' });
      expect(sent.ok).toBe(true);
      const event = await delivered;
      expect(event).toMatchObject({ type: 'message.created', message: { content: sent.message.content, sequence: sent.message.sequence, id: sent.message.id } });
      const receiptEvent=waitForMatch<{membershipId:string;state:string;lastReadSequence:string}>(sender,'receipt:updated',event=>event.membershipId===memberMembership&&event.state==='read');
      await expect(ack<{ok:boolean;receipt:{lastReadSequence:string}}>(receiver2,'receipt:update',{conversationId:directId,state:'read',sequence:sent.message.sequence})).resolves.toMatchObject({ok:true,receipt:{lastReadSequence:sent.message.sequence}});
      await expect(receiptEvent).resolves.toMatchObject({membershipId:memberMembership,state:'read',lastReadSequence:sent.message.sequence});
      const unread=await ack<{ok:boolean;counts:Array<{conversationId:string;count:number}>}>(receiver2,'unread:get',{});
      expect(unread.counts.find(row=>row.conversationId===directId)?.count).toBe(0);
      const offline=waitForMatch<{membershipId:string;state:string}>(sender,'presence:changed',event=>event.membershipId===memberMembership&&event.state==='offline');
      receiver2.disconnect();
      await expect(offline).resolves.toMatchObject({membershipId:memberMembership,state:'offline'});
      await connectSocket(receiver2);
      expect((await ack<{ok:boolean}>(receiver2,'conversation:subscribe',{conversationId:directId})).ok).toBe(true);
      const recovered = await ack<{ ok: boolean; items: Array<{ content: string }> }>(receiver2, 'message:sync', { conversationId: directId, after: (Number(sent.message.sequence) - 1).toString() });
      expect(recovered.items.some(message => message.content === 'socket persistence')).toBe(true);
      const history = await service.history(member, directId);
      expect(history.some(message => message.content === 'socket persistence')).toBe(true);

      // Hold the real poll loop, inject one transient transaction failure, and
      // exercise the actual retry path against durable pending outbox rows.
      const dispatch = gateway as unknown as { dispatch: () => Promise<void>; timer: NodeJS.Timeout; prisma: PrismaService };
      for (let attempt = 0; attempt < 20; attempt++) {
        const pending = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.count({ where: { tenantId: owner.tenantId, processedAt: null } }));
        if (pending === 0) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      const pendingBefore = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.count({ where: { tenantId: owner.tenantId, processedAt: null } }));
      expect(pendingBefore).toBe(0);
      clearInterval(dispatch.timer);
      // A transient failure in a single subscriber's protected message read
      // must leave the event pending (the old dispatcher silently lost it).
      const gatewayWithDelivery = gateway as unknown as { dispatch: () => Promise<void>; timer: NodeJS.Timeout; messaging: MessagingService };
      const originalMessaging = gatewayWithDelivery.messaging;
      const failedRecipientMessage = await service.send(owner, directId, randomUUID(), 'recipient lookup retry');
      let failRecipientOnce = true;
      gatewayWithDelivery.messaging = new Proxy(originalMessaging, { get(target, property, receiver) {
        if (property === 'getMessage') return async (...args: Parameters<MessagingService['getMessage']>) => {
          if (failRecipientOnce) { failRecipientOnce = false; throw new Error('transient recipient message lookup'); }
          return target.getMessage(...args);
        };
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      const retryDeliveryEvents: string[] = [];
      receiver2.on('message:created', (event: { message: { id: string } }) => { if (event.message.id === failedRecipientMessage.id) retryDeliveryEvents.push(event.message.id); });
      await dispatch.dispatch();
      const recipientFailure = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.findFirstOrThrow({ where: { tenantId: owner.tenantId, messageId: failedRecipientMessage.id } }));
      expect(recipientFailure.processedAt).toBeNull();
      expect(recipientFailure.attempts).toBe(0);
      expect(retryDeliveryEvents).toHaveLength(0);
      const recipientRetryEvent = waitForMatch<{ message: { id: string } }>(receiver2, 'message:created', event => event.message.id === failedRecipientMessage.id);
      await dispatch.dispatch();
      await expect(recipientRetryEvent).resolves.toMatchObject({ message: { id: failedRecipientMessage.id } });
      await new Promise(resolve => setTimeout(resolve, 80));
      expect(retryDeliveryEvents).toHaveLength(1);
      const recipientRetry = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.findFirstOrThrow({ where: { tenantId: owner.tenantId, messageId: failedRecipientMessage.id } }));
      expect(recipientRetry.processedAt).toBeInstanceOf(Date);
      expect(recipientRetry.attempts).toBe(1);
      gatewayWithDelivery.messaging = originalMessaging;

      const retryMessage = await service.send(owner, directId, randomUUID(), 'outbox retry recovery');
      let injectFailure = true;
      dispatch.prisma = new Proxy(db, { get(target, property, receiver) {
        if (property === 'transactionWithTenant') return (tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          if (injectFailure) { injectFailure = false; return Promise.reject(new Error('transient outbox poll failure')); }
          return target.transactionWithTenant(tenantId, work);
        };
        return Reflect.get(target, property, receiver);
      } });
      await dispatch.dispatch();
      const afterFailure = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.findFirstOrThrow({ where: { tenantId: owner.tenantId, messageId: retryMessage.id } }));
      expect(afterFailure.processedAt).toBeNull();
      expect(afterFailure.attempts).toBe(0);
      const retriedEvent = waitForMatch<{ message: { id: string } }>(receiver2, 'message:created', event => event.message.id === retryMessage.id);
      await dispatch.dispatch();
      await expect(retriedEvent).resolves.toMatchObject({ message: { id: retryMessage.id } });
      const afterRetry = await db.transactionWithTenant(owner.tenantId, tx => tx.outboxEvent.findFirstOrThrow({ where: { tenantId: owner.tenantId, messageId: retryMessage.id } }));
      expect(afterRetry.processedAt).toBeInstanceOf(Date);
      expect(afterRetry.attempts).toBe(1);

      // Durable receipt acknowledgement must not wait for recipient rechecks.
      const gatewayWithMemberships = gateway as unknown as { memberships: MembershipService };
      const originalMemberships = gatewayWithMemberships.memberships;
      let releaseRecipientCheck!: () => void;
      let recipientCheckStarted!: () => void;
      const recipientGate = new Promise<void>(resolve => { releaseRecipientCheck = resolve; });
      const recipientStarted = new Promise<void>(resolve => { recipientCheckStarted = resolve; });
      let membershipCalls = 0;
      gatewayWithMemberships.memberships = new Proxy(originalMemberships, { get(target, property, receiver) {
        if (property === 'verifyActiveMembership') return async (...args: Parameters<MembershipService['verifyActiveMembership']>) => {
          membershipCalls++;
          if (membershipCalls === 2) { recipientCheckStarted(); await recipientGate; }
          return target.verifyActiveMembership(...args);
        };
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      const gatedReceiptEvent = waitForMatch<{ membershipId: string; state: string }>(sender, 'receipt:updated', event => event.membershipId === memberMembership && event.state === 'delivered');
      const receiptStartedAt = Date.now();
      const durableReceiptAck = ack<{ok:boolean;receipt:{lastDeliveredSequence:string}}>(receiver2,'receipt:update',{conversationId:directId,state:'delivered',sequence:sent.message.sequence});
      try {
        await recipientStarted;
        const receiptAck = await durableReceiptAck;
        expect(receiptAck).toMatchObject({ok:true,receipt:{lastDeliveredSequence:sent.message.sequence}});
        expect(Date.now() - receiptStartedAt).toBeLessThan(5_000);
      } finally {
        releaseRecipientCheck();
        gatewayWithMemberships.memberships = originalMemberships;
      }
      await expect(gatedReceiptEvent).resolves.toMatchObject({membershipId:memberMembership,state:'delivered'});

      // Exercise the shared pool under concurrent sends, both receipt states,
      // and bounded-concurrency outbox recipient checks.
      const cursorBeforeLoad = (await service.get(owner,directId)).lastSequence;
      const concurrentSends = Promise.all(Array.from({length:6},(_,index)=>service.send(owner,directId,randomUUID(),`pool overlap ${index}`)));
      const [, concurrentRead, concurrentDelivered] = await Promise.all([
        concurrentSends,
        service.receipt(member,directId,'read',cursorBeforeLoad),
        service.receipt(member,directId,'delivered',cursorBeforeLoad),
        dispatch.dispatch(),
      ]);
      const sequenced = await concurrentSends;
      expect(sequenced.map(item=>item.sequence).sort((a,b)=>BigInt(a)<BigInt(b)?-1:1)).toEqual(sequenced.map((_,index)=>(BigInt(cursorBeforeLoad)+BigInt(index)+1n).toString()));
      expect(BigInt(concurrentRead!.lastReadSequence)).toBeGreaterThanOrEqual(BigInt(cursorBeforeLoad));
      expect(BigInt(concurrentDelivered!.lastDeliveredSequence)).toBeGreaterThanOrEqual(BigInt(cursorBeforeLoad));
      await dispatch.dispatch();
      const concurrentOutbox = await db.transactionWithTenant(owner.tenantId,tx=>tx.outboxEvent.count({where:{tenantId:owner.tenantId,messageId:{in:sequenced.map(item=>item.id)},processedAt:null}}));
      expect(concurrentOutbox).toBe(0);

      const offlineAgain=waitForMatch<{membershipId:string;state:string}>(sender,'presence:changed',event=>event.membershipId===memberMembership&&event.state==='offline');
      receiver2.disconnect();
      await offlineAgain;
      const switched=await sessions.bindTenant(ownerToken,foreign.tenantId);
      expect(switched.token).toBeTruthy();
      const disconnected=new Promise<string>(resolve=>sender.once('disconnect',resolve));
      sender.emit('unread:get',{},()=>undefined);
      await expect(disconnected).resolves.toBeTruthy();
      expect(sender.connected).toBe(false);
      const stale=connect(url,{autoConnect:false,auth:{token:ownerToken},transports:['websocket'],reconnection:false});
      const rejected=new Promise<Error>(resolve=>stale.once('connect_error',resolve));
      stale.connect();
      await expect(rejected).resolves.toBeInstanceOf(Error);
      stale.disconnect();
    } finally { sender.disconnect(); receiver.disconnect(); receiver2.disconnect(); }
  }, 60_000);

  it('verifies runtime role and forced RLS on messaging tables', async () => {
    const role = await db.$queryRaw<Array<{ currentUser: string; superuser: boolean; bypass: boolean }>>`SELECT current_user AS "currentUser", r.rolsuper AS superuser, r.rolbypassrls AS bypass FROM pg_roles r WHERE r.rolname = current_user`;
    expect(role[0]).toMatchObject({ currentUser: 'motionexai_app', superuser: false, bypass: false });
    const tables = await db.$queryRaw<Array<{ relname: string; enabled: boolean; forced: boolean; owner: boolean; selectGrant: boolean; insertGrant: boolean; updateGrant: boolean; deleteGrant: boolean }>>`
      SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
        pg_has_role(current_user, c.relowner, 'MEMBER') AS owner,
        has_table_privilege(current_user,c.oid,'SELECT') AS "selectGrant",
        has_table_privilege(current_user,c.oid,'INSERT') AS "insertGrant",
        has_table_privilege(current_user,c.oid,'UPDATE') AS "updateGrant",
        has_table_privilege(current_user,c.oid,'DELETE') AS "deleteGrant"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname IN ('conversations','messages','message_receipts','message_outbox')`;
    expect(tables).toHaveLength(4);
    expect(tables.every(table => table.enabled && table.forced && !table.owner && table.selectGrant && table.insertGrant && table.updateGrant && table.deleteGrant)).toBe(true);
  });

  it('denies REST and Socket.IO access after a tenant membership is suspended', async () => {
    const client = connect(`http://127.0.0.1:${port}`, { autoConnect: false, auth: { token: memberToken }, transports: ['websocket'], reconnection: false });
    try {
      await connectSocket(client);
      expect((await ack<{ok:boolean}>(client,'conversation:subscribe',{conversationId:directId})).ok).toBe(true);
      await db.transactionWithTenant(member.tenantId, tx => tx.membership.update({ where: { id: memberMembership }, data: { status: 'suspended' } }));
      const disconnected = new Promise<string>(resolve => client.once('disconnect', resolve));
      client.emit('unread:get', {}, () => undefined);
      await expect(disconnected).resolves.toBeTruthy();
      await expect(service.get(member, directId)).rejects.toMatchObject({ status: 403 });
    } finally { client.disconnect(); }
  });

  it.skipIf(process.env.O13C_RUN_PERFORMANCE !== '1')('R-083 diagnoses service, HTTP, authorization, notification and recipient-delivery latency', async () => {
    const performanceOwnerUser=await user('performance-owner');const performanceMemberUser=await user('performance-member');
    const performanceWorkspace=await createWorkspace('performance',performanceOwnerUser);
    const owner:ActorContext={userId:performanceOwnerUser.id,tenantId:performanceWorkspace.tenantId,role:Roles.Owner};
    const performanceMember=await db.transactionWithTenant(owner.tenantId,tx=>tx.membership.create({data:{tenantId:owner.tenantId,userId:performanceMemberUser.id,role:Roles.Member}}));
    const performanceMemberSession=await sessions.issueSession({userId:performanceMemberUser.id,keycloakSub:performanceMemberUser.keycloakSub,tenantId:owner.tenantId});sessionIds.push(performanceMemberSession.session.id);
    const member:ActorContext={userId:performanceMemberUser.id,tenantId:owner.tenantId,role:Roles.Member};
    const ownerToken=performanceWorkspace.token,memberToken=performanceMemberSession.token;
    const directId=(await service.direct(owner,performanceMember.id)).id;
    const summary=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);const pct=(p:number)=>sorted[Math.ceil(p*sorted.length)-1]??0;return {n:values.length,p50Ms:Number(pct(.5).toFixed(1)),p95Ms:Number(pct(.95).toFixed(1)),meanMs:Number((values.reduce((a,b)=>a+b,0)/Math.max(1,values.length)).toFixed(1))};};
    const queryNames=Object.keys(queryDurations);const reset=()=>{for(const values of Object.values(queryDurations))values.length=0;lockAcquireMs.length=0;actorCheckMs.length=0;guardCheckMs.length=0;tenantTransactionMs.length=0;};
    const lockAcquireMs:number[]=[],actorCheckMs:number[]=[],guardCheckMs:number[]=[],tenantTransactionMs:number[]=[];
    const originalLock=rbac.lockTenant.bind(rbac),originalActor=rbac.currentActor.bind(rbac),originalGuard=guard.canActivate.bind(guard);
    const originalTransaction=db.transactionWithTenant.bind(db);
    db.transactionWithTenant=async(tenantId,fn)=>{const at=performance.now();try{return await originalTransaction(tenantId,fn);}finally{tenantTransactionMs.push(performance.now()-at);}};
    rbac.lockTenant=async(tx,tenantId)=>{const at=performance.now();try{await originalLock(tx,tenantId);}finally{lockAcquireMs.push(performance.now()-at);}};
    rbac.currentActor=async(tx,actor)=>{const at=performance.now();try{return await originalActor(tx,actor);}finally{actorCheckMs.push(performance.now()-at);}};
    guard.canActivate=async(context)=>{const at=performance.now();try{return await originalGuard(context);}finally{guardCheckMs.push(performance.now()-at);}};
    const notifications=new NotificationsService(db,rbac);
    try {

    const pgSamples:{connections:number;advisoryWaiters:number;lockWaiters:number}[]=[];let sampling=false;
    const startPgSampler=()=>setInterval(()=>{if(sampling)return;sampling=true;void migration.$queryRaw<Array<{connections:number;advisoryWaiters:number;lockWaiters:number}>>`
      SELECT count(*) FILTER (WHERE usename='motionexai_app')::int AS connections,
        count(*) FILTER (WHERE usename='motionexai_app' AND wait_event_type='Lock' AND wait_event='advisory')::int AS "advisoryWaiters",
        count(*) FILTER (WHERE usename='motionexai_app' AND wait_event_type='Lock')::int AS "lockWaiters"
      FROM pg_stat_activity WHERE datname=current_database()`
      .then(rows=>{if(rows[0])pgSamples.push(rows[0]);}).catch(()=>undefined).finally(()=>{sampling=false;});},20);
    const stopPgSampler=async(timer:NodeJS.Timeout)=>{clearInterval(timer);while(sampling)await new Promise(r=>setTimeout(r,2));};
    const summarizeQueries=()=>Object.fromEntries(queryNames.map(name=>[name,summary(queryDurations[name]??[])]));
    const runMetered=async<T>(work:()=>Promise<T>)=>{
      reset();pgSamples.length=0;const timer=startPgSampler();const cpu=process.cpuUsage();const rss=process.memoryUsage().rss;const at=performance.now();
      let value:T;try{value=await work();}finally{await stopPgSampler(timer);}const elapsed=performance.now()-at;const cpuUsed=process.cpuUsage(cpu);
      const maxConnections=Math.max(0,...pgSamples.map(x=>x.connections)),maxAdvisory=Math.max(0,...pgSamples.map(x=>x.advisoryWaiters));
      const waitSamples=pgSamples.reduce((sum,x)=>sum+x.advisoryWaiters,0);
      return {value,elapsedMs:elapsed,cpuMs:(cpuUsed.user+cpuUsed.system)/1000,rssBeforeBytes:rss,rssAfterBytes:process.memoryUsage().rss,lockAcquireMs:[...lockAcquireMs],actorCheckMs:[...actorCheckMs],guardCheckMs:[...guardCheckMs],tenantTransactionMs:[...tenantTransactionMs],queries:summarizeQueries(),pg:{samples:pgSamples.length,maxAppConnections:maxConnections,maxAdvisoryWaiters:maxAdvisory,advisoryWaitSampleMs:waitSamples*20}};
    };
    const sendDirect=async(content:string)=>service.send(owner,directId,randomUUID(),content);
    const sendHttp=async(content:string)=>{
      const requestStart=performance.now();const response=await fetch(`http://127.0.0.1:${apiPort}/v1/messaging/conversations/${directId}/messages`,{method:'POST',headers:{authorization:`Bearer ${ownerToken}`,'content-type':'application/json'},body:JSON.stringify({clientMessageId:randomUUID(),content})});
      const ackAt=performance.now();if(!response.ok)throw new Error(`Synthetic HTTP send failed with ${response.status}`);const message=await response.json() as {id:string;sequence:string;content:string};return {message,requestStart,ackAt};
    };
    const runLoad=async(concurrency:number,send:(content:string)=>Promise<unknown>,label:string)=>{
      const ids:string[]=[];const metered=await runMetered(async()=>{const latencies:number[]=[];const start=performance.now();for(let base=0;base<40;base+=concurrency){const batch=Array.from({length:Math.min(concurrency,40-base)},async(_,offset)=>{const index=base+offset;const at=performance.now();const result=await send(`O13C-${label}-c${concurrency}-${index}-${randomUUID()}`);latencies.push(performance.now()-at);if(result&&typeof result==='object'&&'id'in result)ids.push(String((result as {id:string}).id));if(result&&typeof result==='object'&&'message'in result)ids.push(String((result as {message:{id:string}}).message.id));});await Promise.all(batch);}return {latencies,elapsedMs:performance.now()-start};});
      const latencies=metered.value.latencies,elapsed=metered.value.elapsedMs;
      console.info('[R-083 workload]',JSON.stringify({path:label,concurrency,messages:latencies.length,ack:summary(latencies),elapsedMs:Number(elapsed.toFixed(1)),throughputPerSecond:Number((40*1000/elapsed).toFixed(2)),authorization:summary(metered.actorCheckMs),advisoryLockCall:summary(metered.lockAcquireMs),tenantTransactions:summary(metered.tenantTransactionMs),guard:summary(metered.guardCheckMs),queries:metered.queries,pg:metered.pg,cpuMs:Number(metered.cpuMs.toFixed(1)),rssDeltaBytes:metered.rssAfterBytes-metered.rssBeforeBytes}));
      expect(latencies).toHaveLength(40);return ids;
    };
    const drainNotifications=async(messageIds:string[])=>{
      const pending=()=>db.transactionWithTenant(owner.tenantId,tx=>tx.notificationJob.count({where:{tenantId:owner.tenantId,messageId:{in:messageIds},state:'pending'}}));
      const pendingBefore=await pending();
      const metered=await runMetered(async()=>{let batches=0;let count=await pending();while(count>0&&batches<10){await notifications.processTenant(owner.tenantId);batches++;const next=await pending();if(next===count)break;count=next;}return {batches,pendingAfter:count};});
      const ready=await db.transactionWithTenant(owner.tenantId,tx=>tx.notificationJob.count({where:{tenantId:owner.tenantId,messageId:{in:messageIds},state:'ready'}}));
      return {pendingBefore,ready,batches:metered.value.batches,pendingAfter:metered.value.pendingAfter,elapsedMs:metered.elapsedMs,queries:metered.queries,pg:metered.pg};
    };
    const localNetwork={ip:'127.0.0.1',userAgent:'O13C synthetic performance probe'};
    const noNetwork:number[]=[],withNetwork:number[]=[];
    for(let i=0;i<20;i++){let at=performance.now();await sessions.validate(ownerToken);noNetwork.push(performance.now()-at);at=performance.now();await sessions.validate(ownerToken,localNetwork);withNetwork.push(performance.now()-at);}
    console.info('[R-083 conditional-access overhead]',JSON.stringify({withoutNetwork:summary(noNetwork),withNetwork:summary(withNetwork),pairedP50DeltaMs:Number((summary(withNetwork).p50Ms-summary(noNetwork).p50Ms).toFixed(1))}));

    const allIds:string[]=[];
    for(const concurrency of [1,4,8])allIds.push(...await runLoad(concurrency,sendDirect,'service'));
    const directFanout=await drainNotifications(allIds);
    console.info('[R-083 notification processing]',JSON.stringify({messages:allIds.length,...directFanout,msPerJob:Number((directFanout.elapsedMs/Math.max(1,directFanout.pendingBefore)).toFixed(1))}));
    expect(directFanout.pendingAfter).toBe(0);expect(directFanout.ready).toBe(directFanout.pendingBefore);

    const httpIds:string[]=[];
    for(const concurrency of [1,4,8])httpIds.push(...await runLoad(concurrency,sendHttp,'http'));
    const httpFanout=await drainNotifications(httpIds);
    console.info('[R-083 HTTP notification processing]',JSON.stringify({messages:httpIds.length,...httpFanout,msPerJob:Number((httpFanout.elapsedMs/Math.max(1,httpFanout.pendingBefore)).toFixed(1))}));
    expect(httpFanout.pendingAfter).toBe(0);expect(httpFanout.ready).toBe(httpFanout.pendingBefore);

    if(gateway)await gateway.close();gateway=undefined;if(http?.listening)await new Promise<void>(resolve=>http.close(()=>resolve()));
    http=createServer();gateway=new RealtimeGateway(http,sessions,new MembershipService(db),db,service);http.listen(0,'127.0.0.1');if(!http.listening)await new Promise<void>(resolve=>http.once('listening',resolve));port=(http.address() as {port:number}).port;
    const ownerSocket=connect(`http://127.0.0.1:${port}`,{autoConnect:false,auth:{token:ownerToken},transports:['websocket'],reconnection:false});const receiver=connect(`http://127.0.0.1:${port}`,{autoConnect:false,auth:{token:memberToken},transports:['websocket'],reconnection:false});
    try{
      await Promise.all([connectSocket(ownerSocket),connectSocket(receiver)]);
      const drainDeadline=Date.now()+20000;let pending=1;while(pending&&Date.now()<drainDeadline){pending=await db.transactionWithTenant(owner.tenantId,tx=>tx.outboxEvent.count({where:{tenantId:owner.tenantId,processedAt:null}}));if(pending)await new Promise(r=>setTimeout(r,250));}expect(pending).toBe(0);
      expect(await ack<{ok:boolean}>(receiver,'conversation:subscribe',{conversationId:directId})).toMatchObject({ok:true});
      const deliveries=new Map<string,number>(),expected=new Set<string>();receiver.on('message:created',(event:{message:{content:string}})=>{if(expected.has(event.message.content))deliveries.set(event.message.content,performance.now());});
      const results=await runMetered(async()=>{const sends:{content:string;start:number;ack:number}[]=[];for(let base=0;base<40;base+=8)await Promise.all(Array.from({length:8},async(_,offset)=>{const index=base+offset,content=`O13C-delivery-${index}-${randomUUID()}`;expected.add(content);const sent=await sendHttp(content);sends.push({content,start:sent.requestStart,ack:sent.ackAt});}));const deadline=Date.now()+30000;while(deliveries.size<40&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));return sends;});
      const latency=results.value.map(x=>deliveries.has(x.content)?deliveries.get(x.content)!-x.start:NaN).filter(Number.isFinite);const ackToDelivery=results.value.map(x=>deliveries.has(x.content)?deliveries.get(x.content)!-x.ack:NaN).filter(Number.isFinite);
      console.info('[R-083 actual recipient delivery]',JSON.stringify({messages:results.value.length,delivered:deliveries.size,HTTPAck:summary(results.value.map(x=>x.ack-x.start)),requestToDelivery:summary(latency),ackToDelivery:summary(ackToDelivery),eventBeforeHTTPAck:ackToDelivery.filter(x=>x<0).length,queries:results.queries,pg:results.pg,cpuMs:Number(results.cpuMs.toFixed(1)),rssDeltaBytes:results.rssAfterBytes-results.rssBeforeBytes}));
      expect(deliveries.size).toBe(40);
      const deliveryIds=await db.transactionWithTenant(owner.tenantId,tx=>tx.message.findMany({where:{tenantId:owner.tenantId,conversationId:directId,content:{startsWith:'O13C-delivery-'}},select:{id:true}}).then(rows=>rows.map(x=>x.id)));
      const deliveryFanout=await drainNotifications(deliveryIds);
      console.info('[R-083 delivery notification processing]',JSON.stringify({messages:deliveryIds.length,...deliveryFanout,msPerJob:Number((deliveryFanout.elapsedMs/Math.max(1,deliveryFanout.pendingBefore)).toFixed(1))}));expect(deliveryFanout.pendingAfter).toBe(0);expect(deliveryFanout.ready).toBe(deliveryFanout.pendingBefore);
    }finally{ownerSocket.disconnect();receiver.disconnect();}
    } finally {
      db.transactionWithTenant=originalTransaction;
      rbac.lockTenant=originalLock;
      rbac.currentActor=originalActor;
      guard.canActivate=originalGuard;
      notifications.onModuleDestroy();
      if(gateway)await gateway.close();gateway=undefined;
      if(http?.listening)await new Promise<void>(resolve=>http.close(()=>resolve()));
      if(apiHttp?.listening)await new Promise<void>(resolve=>apiHttp.close(()=>resolve()));
    }
  },180_000);
});
