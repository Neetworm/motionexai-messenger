import type { NotificationsService, NotificationChange } from '../notifications/notifications.service';
import { Server, type Socket } from 'socket.io';
import type { Server as HttpServer } from 'node:http';
import { SessionService } from '../auth/session.service';
import { MembershipService } from '../auth/membership.service';
import { PrismaService } from '../database/prisma.service';
import { MessagingService } from './messaging.service';
import type { ActorContext } from '../auth/rbac.service';
import { Roles } from '@motionexai/contracts';
import { InvalidSessionTokenError } from '../auth/session-token';
import { requestNetwork } from '../conditional-access/request-network';
import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { SpreadsheetsService } from '../spreadsheets/spreadsheets.service';
import type { SpreadsheetRealtimeEvent } from '@motionexai/contracts';

type SocketActor = ActorContext & { membershipId: string; sessionId: string; token: string };
type ClientSocket = Socket & { data: { actor?: SocketActor } };

class StaleSocketAuthorizationError extends Error {}
const isExpectedRecipientDenial = (error: unknown): boolean => error instanceof InvalidSessionTokenError
  || error instanceof StaleSocketAuthorizationError
  || error instanceof UnauthorizedException
  || error instanceof ForbiddenException
  || error instanceof NotFoundException;

async function mapInBatches<T, R>(items: readonly T[], batchSize: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < items.length; index += batchSize) {
    results.push(...await Promise.all(items.slice(index, index + batchSize).map(work)));
  }
  return results;
}

/** Socket.IO transport. Every operation and delivery revalidates the backing session and membership. */
export class RealtimeGateway {
  private readonly io: Server;
  private timer: NodeJS.Timeout;
  private polling=false;
  private accessTimer: NodeJS.Timeout;
  private checkingAccess=false;
  private unsubscribeNotifications?: () => void;
  private readonly online = new Map<string, Set<string>>();
  constructor(http: HttpServer, private readonly sessions: SessionService, private readonly memberships: MembershipService, private readonly prisma: PrismaService, private readonly messaging: MessagingService, notifications?: NotificationsService, private readonly spreadsheets?: SpreadsheetsService) {
    this.io = new Server(http, { cors: { origin: true, credentials: true } });
    this.io.use((socket, next) => void this.authenticate(socket as ClientSocket).then(() => next()).catch(() => next(new Error('unauthorized'))));
    this.io.on('connection', socket => { const client=socket as ClientSocket; this.onConnection(client); void this.presence(client,true); socket.on('disconnect',()=>void this.presence(client,false)); });
    this.timer = setInterval(() => void this.dispatch(), 500);
    this.accessTimer = setInterval(() => void this.recheckConnections(), 5000);
    this.accessTimer.unref();
    this.unsubscribeNotifications = notifications?.subscribe(change => void this.notificationHint(change));
  }
  private async authenticate(socket: ClientSocket): Promise<void> {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string') throw new Error('unauthorized');
    const { session } = await this.sessions.validate(token, requestNetwork(socket.request));
    if (!session.currentTenantId) throw new Error('workspace required');
    const membership = await this.memberships.verifyActiveMembership(session.userId, session.currentTenantId);
    if (!membership) throw new Error('membership required');
    socket.data.actor = { userId: session.userId, tenantId: session.currentTenantId, membershipId: membership.id, role: membership.role as ActorContext['role'], sessionId: session.id, token };
  }
  private onConnection(socket: ClientSocket): void {
    const authenticated=socket.data.actor;if(authenticated) void socket.join(`tenant:${authenticated.tenantId}:presence`);
    socket.on('conversation:subscribe', async (input: { conversationId?: string }, ack?: (v: unknown) => void) => {
      try { const actor = await this.revalidate(socket); const id = input?.conversationId; if (!id) throw new Error('invalid conversation'); await this.messaging.get(actor, id); await socket.join(this.room(actor.tenantId, id)); ack?.({ ok: true }); }
      catch { ack?.({ ok: false, error: 'not_found' }); }
    });
    socket.on('conversation:unsubscribe', async (input: { conversationId?: string },ack?:(v:unknown)=>void) => { try{const a=await this.revalidate(socket);if(input?.conversationId)await socket.leave(this.room(a.tenantId,input.conversationId));ack?.({ok:true});}catch{ack?.({ok:false,error:'unauthorized'});} });
    socket.on('message:send', async (input: { conversationId: string; clientMessageId: string; content: string; attachmentId?: string }, ack?: (v: unknown) => void) => {
      try { const actor=await this.revalidate(socket); const message=await this.messaging.send(actor,input?.conversationId,input?.clientMessageId,input?.content,input?.attachmentId); ack?.({ok:true,message}); }
      catch { ack?.({ok:false,error:'message_rejected'}); }
    });
    socket.on('message:sync', async (input: { conversationId: string; after?: string }, ack?: (v: unknown) => void) => {
      try { const actor=await this.revalidate(socket); ack?.({ok:true,...await this.messaging.sync(actor,input.conversationId,input.after)}); }
      catch { ack?.({ok:false,error:'not_found'}); }
    });
    socket.on('receipt:update', async (input:{conversationId:string;state:'delivered'|'read';sequence:string},ack?:(v:unknown)=>void)=>{
      try {
        const actor=await this.revalidate(socket);
        const receipt=await this.messaging.receipt(actor,input.conversationId,input.state,input.sequence);
        const {membershipId,...receiptView}=receipt;
        // The durable cursor is committed before acknowledging. Recipient
        // validation and transport work happen afterward and hold no DB tx.
        ack?.({ok:true,receipt:receiptView});
        void this.broadcastReceipt(actor.tenantId,input.conversationId,{...receiptView,membershipId,state:input.state});
      } catch { ack?.({ok:false,error:'receipt_rejected'}); }
    });
    socket.on('unread:get',async(_input:unknown,ack?:(v:unknown)=>void)=>{try{const actor=await this.revalidate(socket);ack?.({ok:true,counts:await this.messaging.unread(actor)});}catch{ack?.({ok:false,error:'unauthorized'});}});
    if (this.spreadsheets) {
      socket.on('spreadsheet:subscribe', async (input: { spreadsheetId?: string }, ack?: (v: unknown) => void) => {
        const requestedId = typeof input?.spreadsheetId === 'string' ? input.spreadsheetId : null;
        try {
          const actor = await this.revalidate(socket);
          if (!input?.spreadsheetId) throw new NotFoundException('Spreadsheet not found');
          const id = input.spreadsheetId;
          await this.spreadsheets!.getSnapshot(actor, id);
          await socket.join(this.spreadsheetRoom(actor.tenantId, id));
          const snapshot = await this.spreadsheets!.getSnapshot(actor, id);
          ack?.({ ok: true, revision: snapshot.document.revision, role: snapshot.document.role });
        } catch (error) {
          const actor = socket.data.actor;
          if (requestedId && actor) await socket.leave(this.spreadsheetRoom(actor.tenantId, requestedId));
          // Session replacement and transient backend failures are recoverable;
          // only a confirmed missing/unauthorized spreadsheet is a denial.
          if (error instanceof NotFoundException) ack?.({ ok: false, error: 'not_found' });
          else if (isExpectedRecipientDenial(error)) ack?.({ ok: false, error: 'unauthorized' });
          else ack?.({ ok: false, error: 'unavailable' });
        }
      });
      socket.on('spreadsheet:unsubscribe', async (input: { spreadsheetId?: string }, ack?: (v: unknown) => void) => {
        try {
          const actor = await this.revalidate(socket);
          if (input?.spreadsheetId) await socket.leave(this.spreadsheetRoom(actor.tenantId, input.spreadsheetId));
          ack?.({ ok: true });
        } catch { ack?.({ ok: false, error: 'unauthorized' }); }
      });
    }
  }
  private room(tenantId: string, conversationId: string): string { return `tenant:${tenantId}:conversation:${conversationId}`; }
  private spreadsheetRoom(tenantId: string, spreadsheetId: string): string { return `tenant:${tenantId}:spreadsheet:${spreadsheetId}`; }
  private async presence(socket:ClientSocket,joining:boolean):Promise<void>{const a=socket.data.actor;if(!a)return;try{if(joining)await this.revalidate(socket);const key=`${a.tenantId}:${a.userId}`;let ids=this.online.get(key);if(!ids){ids=new Set();this.online.set(key,ids);}const was=ids.size>0;if(joining)ids.add(socket.id);else ids.delete(socket.id);const active=ids.size>0;if(!active)this.online.delete(key);if(was!==active){const member=await this.memberships.verifyActiveMembership(a.userId,a.tenantId);if(member){const payload={tenantId:a.tenantId,membershipId:member.id,state:active?'online':'offline'};for(const recipient of this.io.sockets.sockets.values()){try{const ra=await this.revalidate(recipient as ClientSocket);if(ra.tenantId===a.tenantId)recipient.emit('presence:changed',payload);}catch{/* stale recipient */}}}}}catch{/* invalid/revoked connection is never announced */}}
  private async revalidate(socket: ClientSocket): Promise<ActorContext> {
    const a=socket.data.actor; if(!a) throw new Error('unauthorized');
    let session;
    try { ({session}=await this.sessions.validate(a.token, requestNetwork(socket.request))); }
    catch(error) {
      if(error instanceof InvalidSessionTokenError || error instanceof ForbiddenException || error instanceof UnauthorizedException) {
        let membershipLost = false;
        try { membershipLost = (await this.memberships.verifyActiveMembership(a.userId, a.tenantId)) === null; } catch { /* no access-loss signal on an inconclusive check */ }
        await this.clearSpreadsheetRooms(socket, membershipLost);
        socket.disconnect(true);
      }
      throw error;
    }
    if(session.id!==a.sessionId||session.userId!==a.userId||session.currentTenantId!==a.tenantId) { await this.clearSpreadsheetRooms(socket); socket.disconnect(true); throw new StaleSocketAuthorizationError('session changed'); }
    const m=await this.memberships.verifyActiveMembership(a.userId,a.tenantId);
    if(!m) { await this.clearSpreadsheetRooms(socket, true); socket.disconnect(true); throw new StaleSocketAuthorizationError('membership revoked'); }
    socket.data.actor = { ...a, membershipId: m.id, role: m.role as ActorContext['role'] };
    return {userId:a.userId,tenantId:a.tenantId,role:m.role as typeof Roles[keyof typeof Roles]};
  }

  /** Leave spreadsheet rooms before closing an invalid socket. Emit the
   * permanent access-loss event only when active membership was confirmed lost. */
  private async clearSpreadsheetRooms(socket: ClientSocket, notifyAccessLoss = false): Promise<void> {
    const actor = socket.data.actor;
    if (!actor) return;
    const prefix = `tenant:${actor.tenantId}:spreadsheet:`;
    for (const name of [...socket.rooms]) {
      if (!name.startsWith(prefix)) continue;
      if (notifyAccessLoss) socket.emit('spreadsheet:access_revoked', { spreadsheetId: name.slice(prefix.length) });
      await socket.leave(name);
    }
  }

  /** Idle sockets also lose access after policy changes, without waiting for a send. */
  private async recheckConnections(): Promise<void> {
    if (this.checkingAccess) return;
    this.checkingAccess=true;
    try { await mapInBatches([...this.io.sockets.sockets.values()],4,async s=>{const client=s as ClientSocket;try{const actor=await this.revalidate(client);if(this.spreadsheets){for(const name of [...client.rooms]){const prefix=`tenant:${actor.tenantId}:spreadsheet:`;if(!name.startsWith(prefix))continue;const id=name.slice(prefix.length);let allowed=true;await this.spreadsheets.emitAccessState({...actor,sessionId:client.data.actor!.sessionId},id,role=>{allowed=role!==null;if(!allowed)client.emit('spreadsheet:access_revoked',{spreadsheetId:id});});if(!allowed)await client.leave(name);}}}catch{/* no delivery on failed checks; expected denials disconnect */}}); }
    finally { this.checkingAccess=false; }
  }

  private async notificationHint(change: NotificationChange): Promise<void> {
    const recipients = [...this.io.sockets.sockets.values()].filter(socket => {
      const actor = (socket as ClientSocket).data.actor;
      return actor?.userId === change.userId && actor.tenantId === change.tenantId;
    });
    await mapInBatches(recipients, 4, async socket => {
      try {
        const actor = await this.revalidate(socket as ClientSocket);
        if (actor.userId === change.userId && actor.tenantId === change.tenantId) {
          socket.emit('notification:changed', { tenantId: actor.tenantId });
        }
      } catch { /* durable REST reads recover; hints carry no notification content */ }
    });
  }

  private async broadcastReceipt(tenantId:string,conversationId:string,payload:unknown):Promise<void>{
    const room=this.room(tenantId,conversationId);
    const recipients=[...this.io.sockets.sockets.values()].filter(s=>s.rooms.has(room));
    await mapInBatches(recipients,4,async recipient=>{
      try {
        const client=recipient as ClientSocket;
        const actor=await this.revalidate(client);
        await this.messaging.get(actor,conversationId);
        recipient.emit('receipt:updated',payload);
      } catch { /* persisted cursor remains available; never send to an unverified recipient */ }
    });
  }

  /** Poll only tenant contexts represented by authenticated live sockets; events stay durable for REST sync. */
  private async dispatch(): Promise<void> {
    if(this.polling)return; this.polling=true;
    try {
    const tenants=new Set<string>(); this.io.sockets.sockets.forEach(s=>{const a=(s as ClientSocket).data.actor;if(a)tenants.add(a.tenantId)});
    for(const tenantId of tenants) try {
      // Read and mark in short tenant transactions only. Authorization queries
      // and socket writes never run inside the outbox transaction.
      const events=await this.prisma.transactionWithTenant(tenantId,tx=>tx.outboxEvent.findMany({where:{tenantId,eventType:'message.created',processedAt:null},orderBy:{createdAt:'asc'},take:50}));
      for(const event of events){
        const payload=event.payload as {conversationId:string};
        const room=this.room(tenantId,payload.conversationId);
        const recipients=[...this.io.sockets.sockets.values()].filter(s=>s.rooms.has(room));
        const attempts=await mapInBatches(recipients,4,async recipient=>{
          const client=recipient as ClientSocket;
          try {
            const actor=await this.revalidate(client);
            const message=await this.messaging.getMessage(actor,payload.conversationId,event.messageId);
            return {kind:'deliver' as const,client,message};
          } catch(error) { return isExpectedRecipientDenial(error)?{kind:'denied' as const}:{kind:'transient' as const}; }
        });
        const transientFailure=attempts.some(attempt=>attempt.kind==='transient');
        if(transientFailure) continue; // leave event pending; retry after transient DB/infrastructure errors
        try {
          for(const attempt of attempts) if(attempt.kind==='deliver') attempt.client.emit('message:created',{eventId:event.id,type:'message.created',tenantId,conversationId:payload.conversationId,message:attempt.message});
        } catch { continue; } // transport failure is retried; consumers deduplicate by persisted message ID/sequence
        await this.prisma.transactionWithTenant(tenantId,tx=>tx.outboxEvent.update({where:{id:event.id},data:{processedAt:new Date(),claimedAt:null,attempts:{increment:1}}}));
      }
      if (this.spreadsheets) await this.dispatchSpreadsheetEvents(tenantId);
    } catch { /* transaction rollback leaves event pending for next poll */ }
    } finally { this.polling=false; }
  }

  private async dispatchSpreadsheetEvents(tenantId: string): Promise<void> {
    if (!this.spreadsheets) return;
    const events = await this.spreadsheets.pendingEvents(tenantId);
    for (const event of events) {
      const payload = event.payload as Record<string, unknown>;
      const spreadsheetId = event.spreadsheetId;
      if (event.eventType === 'access_revoked') {
        const membershipId = payload.membershipId;
        if (typeof membershipId !== 'string') { await this.spreadsheets.markEventProcessed(tenantId, event.id); continue; }
        const room = this.spreadsheetRoom(tenantId, spreadsheetId);
        const clients = [...this.io.sockets.sockets.values()].filter(s => {
          const a = (s as ClientSocket).data.actor;
          return a?.tenantId === tenantId && a.membershipId === membershipId && s.rooms.has(room);
        });
        let failed = false;
        await mapInBatches(clients, 4, async recipient => {
          const client = recipient as ClientSocket;
          try {
            const actor = await this.revalidate(client);
            let restored = false;
            await this.spreadsheets!.emitAccessState({ ...actor, sessionId: client.data.actor!.sessionId }, spreadsheetId, role => {
              restored = role !== null;
              if (!restored) recipient.emit('spreadsheet:access_revoked', { spreadsheetId });
            });
            if (!restored) await client.leave(room);
          }
          catch (error) { if (!isExpectedRecipientDenial(error)) failed = true; }
        });
        const remaining = [...this.io.sockets.sockets.values()].filter(s => s.rooms.has(room) && (s as ClientSocket).data.actor?.membershipId !== membershipId);
        await mapInBatches(remaining, 4, async recipient => {
          const client = recipient as ClientSocket;
          try {
            const actor = await this.revalidate(client);
            await this.spreadsheets!.emitPermissionState({ ...actor, sessionId: client.data.actor!.sessionId }, spreadsheetId, membershipId, role => {
              if (role === 'EDITOR' || role === 'VIEWER') {
                const notice: SpreadsheetRealtimeEvent = { type: 'permission_changed', spreadsheetId, membershipId, role };
                recipient.emit('spreadsheet:event', notice);
              }
            });
          } catch (error) { if (!isExpectedRecipientDenial(error)) failed = true; }
        });
        if (failed) continue;
        await this.spreadsheets.markEventProcessed(tenantId, event.id);
        continue;
      }

      const room = this.spreadsheetRoom(tenantId, spreadsheetId);
      const recipients = [...this.io.sockets.sockets.values()].filter(s => s.rooms.has(room));
      const realtime = payload as unknown as SpreadsheetRealtimeEvent;
      if (realtime.type === 'permission_changed' && typeof realtime.membershipId === 'string') {
        let failed = false;
        await mapInBatches(recipients, 4, async recipient => {
          const client = recipient as ClientSocket;
          try {
            const actor = await this.revalidate(client);
            await this.spreadsheets!.emitPermissionState({ ...actor, sessionId: client.data.actor!.sessionId }, spreadsheetId, realtime.membershipId, role => {
              const current: SpreadsheetRealtimeEvent = { type: 'permission_changed', spreadsheetId, membershipId: realtime.membershipId, role: role === 'EDITOR' || role === 'VIEWER' ? role : null };
              recipient.emit('spreadsheet:event', current);
            });
          } catch (error) { if (!isExpectedRecipientDenial(error)) failed = true; }
        });
        if (failed) continue;
        await this.spreadsheets.markEventProcessed(tenantId, event.id);
        continue;
      }
      let failed = false;
      await mapInBatches(recipients, 4, async recipient => {
        const client = recipient as ClientSocket;
        try {
          const actor = await this.revalidate(client);
          await this.spreadsheets!.emitIfAuthorized({ ...actor, sessionId: client.data.actor!.sessionId }, spreadsheetId, () => recipient.emit('spreadsheet:event', realtime));
        } catch (error) { if (!isExpectedRecipientDenial(error)) failed = true; }
      });
      if (failed) continue;
      await this.spreadsheets.markEventProcessed(tenantId, event.id);
    }
  }
  async close(): Promise<void> { clearInterval(this.timer); clearInterval(this.accessTimer); this.unsubscribeNotifications?.(); await this.io.close(); }
}
