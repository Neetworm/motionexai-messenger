import {BadRequestException,ConflictException,ForbiddenException,Injectable,NotFoundException} from '@nestjs/common';
import type {Prisma} from '@prisma/client';
import {AuditAction,Roles,type AccessPolicyResponse,type AccessSessionsPage} from '@motionexai/contracts';
import {PrismaService} from '../database/prisma.service';
import {AuditService} from '../auth/audit.service';
import type {CurrentActorContext} from '../auth/rbac.service';
import {checkAccessInTx,retireSessionMedia,type AccessContext} from './access-enforcement';
import {AccessPolicyDeniedError} from './access-error';
import {canPublish,parsePolicyInput,policyAllows,type ClientNetwork} from './ip-policy';
import {canViewSession,canRevokeSession,parseSessionCursor,uuid} from './session-policy';

@Injectable()
export class AccessService {
 constructor(private readonly db:PrismaService,private readonly audit:AuditService){}
 private async authorized<T>(ctx:AccessContext,network:ClientNetwork,fn:(tx:Prisma.TransactionClient,a:CurrentActorContext)=>Promise<T>):Promise<T>{
  const outcome=await this.db.transactionWithTenant(ctx.tenantId,async tx=>{
   const access=await checkAccessInTx(this.db,tx,ctx,network);
   if(!access.allowed)return {allowed:false as const};
   return {allowed:true as const,data:await fn(tx,access.actor)};
  });
  if(!outcome.allowed)throw new AccessPolicyDeniedError();return outcome.data;
 }
 private view(a:CurrentActorContext,network:ClientNetwork,row:{enabled:boolean;cidrs:string[];version:number;updatedAt:Date}|null):AccessPolicyResponse{
  const canEdit=a.role===Roles.Owner;
  return {tenantId:a.tenantId,observedClientIp:network.ip,policy:{enabled:row?.enabled??false,version:row?.version??0,cidrs:canEdit?(row?.cidrs??[]):null,updatedAt:row?.updatedAt.toISOString()??null,canEdit}};
 }
 policy(ctx:AccessContext,network:ClientNetwork){return this.authorized(ctx,network,async(tx,a)=>this.view(a,network,await tx.accessPolicy.findUnique({where:{tenantId:a.tenantId}})));}
 update(ctx:AccessContext,network:ClientNetwork,raw:unknown){return this.authorized(ctx,network,async(tx,a)=>{
  if(a.role!==Roles.Owner)throw new ForbiddenException('Only a workspace owner can change the network policy');
  let input;try{input=parsePolicyInput(raw);}catch(e){throw new BadRequestException(e instanceof Error?e.message:'Invalid policy');}
  const previous=await tx.accessPolicy.findUnique({where:{tenantId:a.tenantId}});
  if(input.expectedVersion!==(previous?.version??0))throw new ConflictException('Policy changed. Reload before editing.');
  if(!canPublish(input,network.ip))throw new BadRequestException('Include your current verified network address before enabling this policy.');
  const data={enabled:input.enabled,cidrs:input.cidrs,version:input.expectedVersion+1,updatedAt:new Date(),updatedByMembershipId:a.membershipId};
  const row=await tx.accessPolicy.upsert({where:{tenantId:a.tenantId},create:{tenantId:a.tenantId,...data},update:data});
  // Existing media grants are direct to the SFU. Retire rooms with sessions
  // whose most recent verified address would not pass the new policy.
  if(row.enabled){
   const leases=await tx.meetingParticipant.findMany({where:{tenantId:a.tenantId,sessionId:{not:null},leaseId:{not:null}},select:{sessionId:true}});
   const ids=[...new Set(leases.flatMap(l=>l.sessionId?[l.sessionId]:[]))];
   if(ids.length){const observed=await tx.accessSessionObservation.findMany({where:{tenantId:a.tenantId,sessionId:{in:ids}},select:{sessionId:true,lastClientIp:true}});const addresses=new Map(observed.map(o=>[o.sessionId,o.lastClientIp]));await retireSessionMedia(tx,a.tenantId,ids.filter(id=>!policyAllows(row,addresses.get(id)??null)));}
  }
  await this.audit.record(tx,a,AuditAction.AccessPolicyUpdated,a.tenantId,{enabled:String(row.enabled),version:String(row.version),cidrCount:String(row.cidrs.length)});
  return this.view(a,network,row);
 });}
 list(ctx:AccessContext,network:ClientNetwork,rawCursor?:string):Promise<AccessSessionsPage>{return this.authorized(ctx,network,async(tx,a)=>{
  let cursor;try{cursor=parseSessionCursor(rawCursor);}catch{throw new BadRequestException('Invalid session cursor');}
  // Session is a global identity table. Filter by CURRENT binding and current
  // tenant membership explicitly; the observations table also enforces RLS.
  const members=await tx.membership.findMany({where:{tenantId:a.tenantId,...(a.role===Roles.Owner?{}:a.role===Roles.Admin?{OR:[{userId:a.userId},{role:{in:[Roles.Manager,Roles.Member]}}]}:{userId:a.userId})},select:{id:true,userId:true,role:true,status:true,user:{select:{displayName:true}}}});
  const authorized=new Map(members.map(m=>[m.userId,m]));
  const rows=await tx.session.findMany({where:{currentTenantId:a.tenantId,userId:{in:[...authorized.keys()]},revokedAt:null,expiresAt:{gt:new Date()},...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:51});
  const page=rows.slice(0,50);const observations=await tx.accessSessionObservation.findMany({where:{tenantId:a.tenantId,sessionId:{in:page.map(s=>s.id)}}});const byId=new Map(observations.map(o=>[o.sessionId,o]));
  const items=page.map(s=>{const m=authorized.get(s.userId)!;const o=byId.get(s.id);return {sessionId:s.id,membershipId:m.id,displayName:m.user.displayName,role:m.role,membershipStatus:m.status,current:s.id===ctx.sessionId,canRevoke:canRevokeSession({...a,sessionId:ctx.sessionId},{userId:s.userId,role:m.role,sessionId:s.id}),createdAt:s.createdAt.toISOString(),expiresAt:s.expiresAt.toISOString(),firstSeenAt:o?.firstSeenAt?.toISOString()??null,lastSeenAt:o?.lastSeenAt?.toISOString()??null,lastClientIp:o?.lastClientIp??null,userAgent:o?.userAgent??null};});
  const last=page.at(-1);return {tenantId:a.tenantId,items,nextCursor:rows.length>50&&last?`${last.createdAt.toISOString()}|${last.id}`:null};
 });}
 revoke(ctx:AccessContext,network:ClientNetwork,id:string){return this.authorized(ctx,network,async(tx,a)=>{
  if(!uuid.test(id))throw new NotFoundException('Session not found');
  const session=await tx.session.findFirst({where:{id,currentTenantId:a.tenantId}});
  if(!session)throw new NotFoundException('Session not found');
  const membership=await tx.membership.findUnique({where:{uq_membership_tenant_user:{tenantId:a.tenantId,userId:session.userId}}});
  if(!membership||!canViewSession(a,membership))throw new NotFoundException('Session not found');
  if(!canRevokeSession({...a,sessionId:ctx.sessionId},{...membership,sessionId:id}))throw new ForbiddenException('This session cannot be revoked here; use sign out for the current session.');
  if(session.revokedAt||session.expiresAt<=new Date())return {tenantId:a.tenantId,revoked:true as const};
  const changed=await tx.session.updateMany({where:{id,userId:session.userId,currentTenantId:a.tenantId,revokedAt:null,expiresAt:{gt:new Date()}},data:{revokedAt:new Date()}});
  if(!changed.count)throw new ConflictException('Session changed. Refresh active sessions.');
  await retireSessionMedia(tx,a.tenantId,[id]);
  await this.audit.record(tx,a,AuditAction.AccessSessionRevoked,id,{membershipId:membership.id});
  return {tenantId:a.tenantId,revoked:true as const};
 });}
}
