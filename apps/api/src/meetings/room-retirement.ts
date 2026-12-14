import { randomUUID } from 'node:crypto';
import type {Meeting,Prisma} from '@prisma/client';
import {RETIRED_ROOM_MS} from './meeting-input';
export const roomName=()=>`mx-${randomUUID()}`;
export const clearLease={leaseId:null,sessionId:null,leaseUntil:null};
/** Caller holds the existing tenant authorization lock. The retired name is
 * never issued again, even if the SFU is unavailable at revocation time. */
export async function rotateMeetingRoom(tx:Prisma.TransactionClient,m:Meeting,removedIdentity:string|null){
 const room=roomName();
 await tx.retiredMeetingRoom.create({data:{tenantId:m.tenantId,room:m.room,removedIdentity,retireUntil:new Date(Date.now()+RETIRED_ROOM_MS)}});
 await tx.meetingParticipant.updateMany({where:{tenantId:m.tenantId,meetingId:m.id},data:clearLease});
 await tx.meeting.update({where:{id:m.id,tenantId:m.tenantId},data:{room}});return room;
}
/** Suspension invalidates the lease atomically, even if the membership is
 * reactivated before the background poll observes the suspension. */
export async function retireMemberMedia(tx:Prisma.TransactionClient,tenantId:string,membershipId:string){
 const rows=await tx.meetingParticipant.findMany({where:{tenantId,membershipId,leaseId:{not:null}},include:{meeting:true}});
 for(const row of rows)await rotateMeetingRoom(tx,row.meeting,membershipId);
}
