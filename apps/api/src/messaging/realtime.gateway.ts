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

type SocketActor = ActorContext & { sessionId: string; token: string };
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
  constructor(http: HttpServer, private readonly sessions: SessionService, private readonly memberships: MembershipService, private readonly prisma: PrismaService, private readonly messaging: MessagingService, notifications?: NotificationsService) {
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
    socket.data.actor = { userId: session.userId, tenantId: session.currentTenantId, role: membership.role as ActorContext['role'], sessionId: session.id, token };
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
  }
  private room(tenantId: string, conversationId: string): string { return `tenant:${tenantId}:conversation:${conversationId}`; }
  private async presence(socket:ClientSocket,joining:boolean):Promise<void>{const a=socket.data.actor;if(!a)return;try{if(joining)await this.revalidate(socket);const key=`${a.tenantId}:${a.userId}`;let ids=this.online.get(key);if(!ids){ids=new Set();this.online.set(key,ids);}const was=ids.size>0;if(joining)ids.add(socket.id);else ids.delete(socket.id);const active=ids.size>0;if(!active)this.online.delete(key);if(was!==active){const member=await this.memberships.verifyActiveMembership(a.userId,a.tenantId);if(member){const payload={tenantId:a.tenantId,membershipId:member.id,state:active?'online':'offline'};for(const recipient of this.io.sockets.sockets.values()){try{const ra=await this.revalidate(recipient as ClientSocket);if(ra.tenantId===a.tenantId)recipient.emit('presence:changed',payload);}catch{/* stale recipient */}}}}}catch{/* invalid/revoked connection is never announced */}}
  private async revalidate(socket: ClientSocket): Promise<ActorContext> {
    const a=socket.data.actor; if(!a) throw new Error('unauthorized');
    let session;
    try { ({session}=await this.sessions.validate(a.token, requestNetwork(socket.request))); }
    catch(error) { if(error instanceof InvalidSessionTokenError || error instanceof ForbiddenException || error instanceof UnauthorizedException) socket.disconnect(true); throw error; }
    if(session.id!==a.sessionId||session.userId!==a.userId||session.currentTenantId!==a.tenantId) { socket.disconnect(true); throw new StaleSocketAuthorizationError('session changed'); }
    const m=await this.memberships.verifyActiveMembership(a.userId,a.tenantId);
    if(!m) { socket.disconnect(true); throw new StaleSocketAuthorizationError('membership revoked'); }
    socket.data.actor = { ...a, role: m.role as ActorContext['role'] };
    return {userId:a.userId,tenantId:a.tenantId,role:m.role as typeof Roles[keyof typeof Roles]};
  }

  /** Idle sockets also lose access after policy changes, without waiting for a send. */
  private async recheckConnections(): Promise<void> {
    if (this.checkingAccess) return;
    this.checkingAccess=true;
    try { await mapInBatches([...this.io.sockets.sockets.values()],4,async s=>{try{await this.revalidate(s as ClientSocket);}catch{/* no delivery on failed checks; expected denials disconnect */}}); }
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
    } catch { /* transaction rollback leaves event pending for next poll */ }
    } finally { this.polling=false; }
  }
  async close(): Promise<void> { clearInterval(this.timer); clearInterval(this.accessTimer); this.unsubscribeNotifications?.(); await this.io.close(); }
}
