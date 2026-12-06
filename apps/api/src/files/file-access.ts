import { NotFoundException } from '@nestjs/common';
import type { FileAsset, Prisma } from '@prisma/client';
import type { AttachmentView, FileStatus, FileView } from '@motionexai/contracts';
import type { CurrentActorContext } from '../auth/rbac.service';
import { channelAccessWhere } from '../auth/channel-access.policy';

/** Same direct-participant and channel visibility rules as MessagingService.authorize(read).
 * Archived resources retain authorized historical access. Active actor is resolved under
 * the existing tenant lock before using this predicate. No administrator bypass. */
export function readableConversationWhere(a: CurrentActorContext): Prisma.ConversationWhereInput {
  return { tenantId: a.tenantId, OR: [
    { kind: 'direct', OR: [{ participantAId: a.membershipId }, { participantBId: a.membershipId }] },
    { kind: 'channel', channel: { is: channelAccessWhere(a) } },
  ] };
}
export function readableFileWhere(a: CurrentActorContext): Prisma.FileAssetWhereInput {
  return { tenantId: a.tenantId, OR: [
    { uploaderMembershipId: a.membershipId, message: { is: null }, status: { notIn: ['deleted','deleting'] } },
    { status: 'ready', message: { is: { tenantId: a.tenantId, conversation: { is: readableConversationWhere(a) } } } },
  ] };
}
export const attachmentView = (f: Pick<FileAsset,'id'|'name'|'size'|'mediaType'>): AttachmentView => ({id:f.id,name:f.name,size:f.size,mediaType:f.mediaType});
export function fileView(f: FileAsset & { message: {id:string; conversationId:string} | null }, a: CurrentActorContext): FileView {
  return { ...attachmentView(f), tenantId:f.tenantId, status:f.status as FileStatus,uploaderMembershipId:f.uploaderMembershipId,createdAt:f.createdAt.toISOString(),conversationId:f.message?.conversationId??null,messageId:f.message?.id??null,canDelete:!f.message && f.uploaderMembershipId===a.membershipId && (f.status==='ready'||(['failed','rejected'].includes(f.status)&&f.storageRemoved)) };
}
/** Called inside the existing message/outbox transaction after currentActor/post authorization.
 * A clean private upload can be attached once. The DB unique FK provides a second guard. */
export async function requireAttachableFile(tx: Prisma.TransactionClient, a: CurrentActorContext, id: string) {
  const file = await tx.fileAsset.findFirst({where:{tenantId:a.tenantId,id,uploaderMembershipId:a.membershipId,status:'ready',storageRemoved:false,message:{is:null}}});
  if(!file) throw new NotFoundException('Available attachment not found');
  return file;
}
