import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CurrentActorContext } from '../auth/rbac.service';
import { canChat } from './meeting-input';
/** Called only within the locked tenant transaction and with currentActor. */
export async function requireMeetingChat(tx: Prisma.TransactionClient, a: CurrentActorContext, conversationId: string, purpose: 'read'|'post') {
  const row = await tx.meeting.findFirst({where:{tenantId:a.tenantId,conversationId,participants:{some:{membershipId:a.membershipId,response:'accepted'}}},select:{status:true}});
  if (!row || !canChat('accepted',row.status,purpose==='post')) throw new NotFoundException('Conversation not found');
}
