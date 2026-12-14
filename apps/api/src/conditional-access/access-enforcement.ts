import {UnauthorizedException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {AuditAction} from '@motionexai/contracts';
import type {PrismaService} from '../database/prisma.service';
import {AuditService} from '../auth/audit.service';
import {RbacService,type ActorContext} from '../auth/rbac.service';
import {rotateMeetingRoom} from '../meetings/room-retirement';
import {policyAllows,type ClientNetwork} from './ip-policy';
import {AccessPolicyDeniedError} from './access-error';
export interface AccessContext extends ActorContext { sessionId:string; expectedTenantId:string|null; }
/** Must hold tenant lock; rotate each affected room once; existing sweep retires SFU rooms. */
export async function retireSessionMedia(tx:Prisma.TransactionClient,tenantId:string,sessionIds:readonly string[]){if(!sessionIds.length)return;const rows=await tx.meetingParticipant.findMany({where:{tenantId,sessionId:{in:[...sessionIds]},leaseId:{not:null}},include:{meeting:true}});const seen=new Set<string>();for(const p of rows){if(seen.has(p.meetingId))continue;seen.add(p.meetingId);await rotateMeetingRoom(tx,p.meeting,p.membershipId);}}
/** Return denial, do not throw until caller commits the audit and media retirement. */
export async function checkAccessInTx(db:PrismaService,tx:Prisma.TransactionClient,context:AccessContext,network:ClientNetwork){
 const a=await new RbacService().currentActor(tx,context);
 const session=await tx.session.findFirst({where:{id:context.sessionId,userId:a.userId,currentTenantId:context.expectedTenantId,revokedAt:null,expiresAt:{gt:new Date()}},select:{id:true,currentTenantId:true}});
 if(!session)throw new UnauthorizedException('Invalid or expired session');
 const policy=await tx.accessPolicy.findUnique({where:{tenantId:a.tenantId}});const allowed=policyAllows(policy,network.ip);const now=new Date();
 const key={tenantId_sessionId:{tenantId:a.tenantId,sessionId:session.id}};const old=await tx.accessSessionObservation.findUnique({where:key});
 if(!allowed){const version=policy!.version;
  // Rate-limit identical denied-session/address audit entries; state remains fail closed.
  if(!old?.lastDeniedAt||old.lastDeniedVersion!==version||old.lastDeniedIp!==network.ip||now.getTime()-old.lastDeniedAt.getTime()>=60000){
   const denied={lastDeniedAt:now,lastDeniedVersion:version,lastDeniedIp:network.ip};await tx.accessSessionObservation.upsert({where:key,create:{tenantId:a.tenantId,userId:a.userId,sessionId:session.id,...denied},update:denied});
   await new AuditService(db).record(tx,a,AuditAction.AccessPolicyDenied,session.id,{policyVersion:String(version),reason:network.ip?'network_not_allowed':'unresolved_client_address',clientIp:network.ip??'unknown'});
  }
  if(session.currentTenantId===a.tenantId)await retireSessionMedia(tx,a.tenantId,[session.id]);return {allowed:false as const,actor:a,policy};
 }
 // Record informational observations, not device identity. Throttle steady-state writes.
 if(!old?.lastSeenAt||old.lastClientIp!==network.ip||old.userAgent!==network.userAgent||now.getTime()-old.lastSeenAt.getTime()>=30000){const observed={firstSeenAt:old?.firstSeenAt??now,lastSeenAt:now,lastClientIp:network.ip,userAgent:network.userAgent};await tx.accessSessionObservation.upsert({where:key,create:{tenantId:a.tenantId,userId:a.userId,sessionId:session.id,...observed},update:observed});}
 return {allowed:true as const,actor:a,policy};
}
export async function enforceTenantAccess(db:PrismaService,context:AccessContext,network:ClientNetwork){const result=await db.transactionWithTenant(context.tenantId,tx=>checkAccessInTx(db,tx,context,network));if(!result.allowed)throw new AccessPolicyDeniedError();return result.actor;}
/** Default only for internal tests/callers without a transport; enabled policy fails closed. */
export const unknownNetwork:ClientNetwork={ip:null,userAgent:null};
