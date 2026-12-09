/** Transactional producer port. No dependency on NotificationModule or message-outbox acknowledgement. */
import type { Prisma, Conversation } from '@prisma/client';
import { parseRole,type NotificationKind } from '@motionexai/contracts';
import { requireChannelAccess } from '../auth/channel-access.policy';
import { requireMeetingChat } from '../meetings/meeting-access';
import { ForbiddenException,NotFoundException } from '@nestjs/common';
import type { CurrentActorContext } from '../auth/rbac.service';
import { uniqueRecipients } from './policy';
export async function conversationEligible(tx:Prisma.TransactionClient,a:CurrentActorContext,c:Conversation,purpose:'read'|'post'='read'):Promise<boolean>{
 try{if(c.tenantId!==a.tenantId)return false;if(c.kind==='direct')return c.participantAId===a.membershipId||c.participantBId===a.membershipId;
 if(c.kind==='channel'&&c.channelId){await requireChannelAccess(tx,a,c.channelId,purpose);return true;}
 if(c.kind==='meeting'){await requireMeetingChat(tx,a,c.id,'read');return true;}return false;
 }catch(e){if(e instanceof ForbiddenException||e instanceof NotFoundException)return false;throw e;}
}
export async function enqueueMessageNotification(tx:Prisma.TransactionClient,c:Conversation,messageId:string,sender:string){
 const tenantId=c.tenantId;let ids:string[]=[];let kind:NotificationKind;
 if(c.kind==='direct'){kind='direct_message';ids=[c.participantAId,c.participantBId].filter((x):x is string=>!!x);}
 else if(c.kind==='channel'&&c.channelId){kind='channel_message';const ch=await tx.channel.findFirstOrThrow({where:{tenantId,id:c.channelId},select:{isDefault:true}});ids=ch.isDefault?(await tx.membership.findMany({where:{tenantId,status:'active'},select:{id:true}})).map(m=>m.id):(await tx.channelMember.findMany({where:{tenantId,channelId:c.channelId},select:{membershipId:true}})).map(m=>m.membershipId);}
 else if(c.kind==='meeting'){kind='meeting_message';ids=(await tx.meetingParticipant.findMany({where:{tenantId,meeting:{conversationId:c.id},response:'accepted'},select:{membershipId:true}})).map(m=>m.membershipId);}else return;
 const candidates=await tx.membership.findMany({where:{tenantId,id:{in:uniqueRecipients(ids,sender)},status:'active'},select:{id:true,userId:true,role:true}});
 const data=[];for(const m of candidates){const role=parseRole(m.role);if(role&&await conversationEligible(tx,{tenantId,membershipId:m.id,userId:m.userId,role},c,'post'))data.push({tenantId,membershipId:m.id,kind,eventKey:`${kind}:${messageId}`,messageId});}
 if(data.length)await tx.notificationJob.createMany({data,skipDuplicates:true});
}
export async function enqueueMeetingNotifications(tx:Prisma.TransactionClient,tenantId:string,meetingId:string,kind:'meeting_invite'|'missed_call',ids:string[]){
 if(ids.length)await tx.notificationJob.createMany({data:uniqueRecipients(ids).map(membershipId=>({tenantId,membershipId,meetingId,kind,eventKey:`${kind}:${meetingId}`})),skipDuplicates:true});
}
/** Select missed transitions before update; caller holds tenant lock. */
export async function enqueueMissed(tx:Prisma.TransactionClient,tenantId:string,where:Prisma.MeetingParticipantWhereInput){
 const rows=await tx.meetingParticipant.findMany({where:{AND:[{tenantId,response:'invited',meeting:{kind:{in:['audio','video']}}},where]},select:{meetingId:true,membershipId:true}});
 if(rows.length)await tx.notificationJob.createMany({data:rows.map(p=>({tenantId,membershipId:p.membershipId,meetingId:p.meetingId,kind:'missed_call',eventKey:`missed_call:${p.meetingId}`})),skipDuplicates:true});
}
