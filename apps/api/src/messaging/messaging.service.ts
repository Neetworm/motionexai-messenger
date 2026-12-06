import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { requireChannelAccess } from '../auth/channel-access.policy';
import type { ConversationView, MessageView } from '@motionexai/contracts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const msgView = (m: { id: string; conversationId: string; senderMembershipId: string; clientMessageId: string; sequence: bigint; content: string; createdAt: Date }): MessageView => ({ ...m, sequence: m.sequence.toString(), createdAt: m.createdAt.toISOString() });

@Injectable()
export class MessagingService {
  constructor(private readonly prisma: PrismaService, private readonly rbac: RbacService) {}

  async direct(actor: ActorContext, targetMembershipId: string): Promise<ConversationView> {
    if (!UUID.test(targetMembershipId)) throw new BadRequestException('Valid membershipId required');
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor);
      if (a.membershipId === targetMembershipId) throw new BadRequestException('Cannot create a direct conversation with yourself');
      const target = await tx.membership.findFirst({ where: { id: targetMembershipId, tenantId: actor.tenantId, status: 'active' }, select: { id: true } });
      if (!target) throw new NotFoundException('Conversation participant not found');
      const [participantAId, participantBId] = [a.membershipId, targetMembershipId].sort();
      const row = await tx.conversation.upsert({ where: { tenantId_participantAId_participantBId: { tenantId: actor.tenantId, participantAId, participantBId } }, create: { tenantId: actor.tenantId, kind: 'direct', participantAId, participantBId }, update: {} });
      return this.view(row);
    });
  }

  async channel(actor: ActorContext, channelId: string): Promise<ConversationView> {
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor);
      await requireChannelAccess(tx, a, channelId, 'read');
      const row = await tx.conversation.upsert({ where: { tenantId_channelId: { tenantId: actor.tenantId, channelId } }, create: { tenantId: actor.tenantId, kind: 'channel', channelId }, update: {} });
      return this.view(row);
    });
  }

  async list(actor: ActorContext): Promise<ConversationView[]> {
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor);
      const rows = await tx.conversation.findMany({ where: { tenantId: actor.tenantId, OR: [{ participantAId: a.membershipId }, { participantBId: a.membershipId }, { kind: 'channel' }] }, orderBy: { updatedAt: 'desc' } });
      const allowed = [];
      for (const row of rows) {
        if (row.kind === 'direct') allowed.push(row);
        else if (row.channelId) { try { await requireChannelAccess(tx, a, row.channelId, 'read'); allowed.push(row); } catch (error) { if (error instanceof NotFoundException || error instanceof ForbiddenException) continue; throw error; } }
      }
      return allowed.map(x => this.view(x));
    });
  }

  async send(actor: ActorContext, conversationId: string, clientMessageId: string, content: string): Promise<MessageView> {
    if (!UUID.test(conversationId) || !UUID.test(clientMessageId)) throw new BadRequestException('Conversation and client message IDs must be UUIDs');
    if (typeof content !== 'string' || !content.trim() || content.trim().length > 10000) throw new BadRequestException('Message content must contain 1 to 10000 characters');
    content = content.trim();
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor);
      const conv = await this.authorize(tx, a, conversationId, 'post');
      const old = await tx.message.findFirst({ where: { tenantId: actor.tenantId, senderMembershipId: a.membershipId, clientMessageId } });
      if (old) { if (old.conversationId !== conv.id || old.content !== content) throw new ConflictException('Idempotency key already used with different message'); return msgView(old); }
      const [locked] = await tx.$queryRaw<{ next_sequence: bigint }[]>`SELECT next_sequence FROM conversations WHERE tenant_id = ${actor.tenantId}::uuid AND id = ${conv.id}::uuid FOR UPDATE`;
      const duplicate = await tx.message.findFirst({ where: { tenantId: actor.tenantId, senderMembershipId: a.membershipId, clientMessageId } });
      if (duplicate) {
        if (duplicate.conversationId !== conv.id || duplicate.content !== content) throw new ConflictException('Idempotency key already used with different message');
        return msgView(duplicate);
      }
      const seq = locked.next_sequence;
      await tx.conversation.update({ where: { id: conv.id, tenantId: actor.tenantId }, data: { nextSequence: { increment: 1 }, updatedAt: new Date() } });
      const m = await tx.message.create({ data: { tenantId: actor.tenantId, conversationId: conv.id, senderMembershipId: a.membershipId, clientMessageId, sequence: seq, content: content.trim() } });
      await tx.outboxEvent.create({ data: { tenantId: actor.tenantId, messageId: m.id, eventType: 'message.created', payload: { messageId: m.id, conversationId: conv.id, sequence: seq.toString() } } });
      return msgView(m);
    });
  }

  async history(actor: ActorContext, conversationId: string, before?: string, limit = 50): Promise<MessageView[]> {
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor); await this.authorize(tx, a, conversationId, 'read');
      const rows = await tx.message.findMany({ where: { tenantId: actor.tenantId, conversationId, ...(before ? { sequence: { lt: BigInt(before) } } : {}) }, orderBy: { sequence: 'desc' }, take: Math.min(Math.max(1, limit), 100) });
      return rows.reverse().map(msgView);
    });
  }

  async sync(actor: ActorContext, conversationId: string, after = '0', limit = 100): Promise<{ items: MessageView[]; highWaterSequence: string }> {
    if (!/^\d+$/.test(after) || BigInt(after) < 0n) throw new BadRequestException('after must be a non-negative sequence');
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor); const c = await this.authorize(tx, a, conversationId, 'read');
      const rows = await tx.message.findMany({ where: { tenantId: actor.tenantId, conversationId, sequence: { gt: BigInt(after) } }, orderBy: { sequence: 'asc' }, take: Math.min(Math.max(1, limit), 500) });
      return { items: rows.map(msgView), highWaterSequence: (c.nextSequence - 1n).toString() };
    });
  }

  async get(actor: ActorContext, conversationId: string): Promise<ConversationView> {
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a = await this.rbac.currentActor(tx, actor); const c = await this.authorize(tx, a, conversationId, 'read'); return this.view(c);
    });
  }

  async getMessage(actor: ActorContext, conversationId: string, messageId: string): Promise<MessageView> {
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a=await this.rbac.currentActor(tx,actor); await this.authorize(tx,a,conversationId,'read');
      const row=await tx.message.findFirst({where:{id:messageId,tenantId:actor.tenantId,conversationId}});
      if(!row) throw new NotFoundException('Message not found'); return msgView(row);
    });
  }

  async receipt(actor: ActorContext, conversationId: string, state: 'delivered'|'read', sequence: string) {
    if (!/^\d+$/.test(sequence)) throw new BadRequestException('Invalid sequence');
    if (state !== 'delivered' && state !== 'read') throw new BadRequestException('Invalid receipt state');
    return this.prisma.transactionWithTenant(actor.tenantId, async tx => {
      const a=await this.rbac.currentActor(tx,actor); const c=await this.authorize(tx,a,conversationId,'read'); const seq=BigInt(sequence);
      const exists=seq===0n || !!(await tx.message.findFirst({where:{tenantId:actor.tenantId,conversationId,sequence:seq},select:{id:true}}));
      if(!exists) throw new NotFoundException('Message not found');
      const delivered=seq;
      const read=state==='read'?seq:0n;
      const [result]=await tx.$queryRaw<Array<{last_delivered_sequence:bigint;last_read_sequence:bigint}>>`
        INSERT INTO message_receipts (tenant_id, conversation_id, membership_id, last_delivered_sequence, last_read_sequence, updated_at)
        VALUES (${actor.tenantId}::uuid, ${c.id}::uuid, ${a.membershipId}::uuid, ${delivered}, ${read}, now())
        ON CONFLICT (tenant_id, conversation_id, membership_id) DO UPDATE SET
          last_delivered_sequence = GREATEST(message_receipts.last_delivered_sequence, EXCLUDED.last_delivered_sequence),
          last_read_sequence = GREATEST(message_receipts.last_read_sequence, EXCLUDED.last_read_sequence),
          updated_at = now()
        RETURNING last_delivered_sequence, last_read_sequence`;
      return {conversationId:c.id,membershipId:a.membershipId,lastDeliveredSequence:result!.last_delivered_sequence.toString(),lastReadSequence:result!.last_read_sequence.toString()};
    });
  }

  async unread(actor: ActorContext) {
    return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{const a=await this.rbac.currentActor(tx,actor);const conversations=await tx.conversation.findMany({where:{tenantId:actor.tenantId,OR:[{participantAId:a.membershipId},{participantBId:a.membershipId},{kind:'channel'}]}});const out=[];for(const c of conversations){try{await this.authorize(tx,a,c.id,'read');const r=await tx.messageReceipt.findUnique({where:{tenantId_conversationId_membershipId:{tenantId:actor.tenantId,conversationId:c.id,membershipId:a.membershipId}}});const count=await tx.message.count({where:{tenantId:actor.tenantId,conversationId:c.id,sequence:{gt:r?.lastReadSequence??0n},senderMembershipId:{not:a.membershipId}}});out.push({conversationId:c.id,count});}catch(error){if(error instanceof NotFoundException||error instanceof ForbiddenException)continue;throw error;}}return out;});
  }

  private async authorize(tx: Prisma.TransactionClient, a: CurrentActorContext, id: string, purpose: 'read' | 'post') {
    const c = await tx.conversation.findFirst({ where: { id, tenantId: a.tenantId } });
    if (!c) throw new NotFoundException('Conversation not found');
    if (c.kind === 'direct' && c.participantAId !== a.membershipId && c.participantBId !== a.membershipId) throw new NotFoundException('Conversation not found');
    if (c.kind === 'channel' && c.channelId) await requireChannelAccess(tx, a, c.channelId, purpose);
    return c;
  }
  private view(c: { id: string; kind: string; channelId: string | null; participantAId?:string|null; participantBId?:string|null; createdAt: Date; nextSequence: bigint }): ConversationView { return { id: c.id, kind: c.kind as 'direct'|'channel', channelId: c.channelId, participantMembershipIds:[c.participantAId,c.participantBId].filter((x):x is string=>!!x), createdAt: c.createdAt.toISOString(), lastSequence: (c.nextSequence - 1n).toString() }; }
}
