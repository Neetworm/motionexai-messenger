import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { enqueueAnnouncementNotifications } from '../notifications/enterprise-intents';
import type { Announcement, AnnouncementTarget, AnnouncementRecipient, Prisma } from '@prisma/client';
import { AuditAction, type AnnouncementAction, type AnnouncementInput, type AnnouncementPage, type AnnouncementReport, type AnnouncementStatus, type AnnouncementView } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { AuditService } from '../auth/audit.service';
import { loadScope, scopeOptions } from './scope';
import { adminRole, canTarget, eligibleRecipients, effectiveStatus, acknowledgementAllowed, transitionAllowed, parseAnnouncement, pageCursor, pageLimit, cursorFor, validId, versionValue, objectValue, type ScopeSnapshot } from './policy';

type Row = Announcement & {targets:AnnouncementTarget[];recipients:AnnouncementRecipient[]};
const include={targets:true,recipients:true} as const;
const iso=(date:Date|null)=>date?.toISOString()??null;
function input<T>(fn:()=>T):T {try{return fn();}catch(e){throw new BadRequestException(e instanceof Error?e.message:'Invalid input');}}
function idValue(id:unknown):string {if(!validId(id))throw new BadRequestException('Invalid announcement ID');return id.toLowerCase();}
function audience(row:Row):AnnouncementInput['audience'] {return row.audience as AnnouncementInput['audience'];}
function ids(row:Row):string[] {return row.targets.map(t=>(t.departmentId??t.teamId??t.membershipId)!);}
function priority(row:Row):AnnouncementInput['priority'] {return row.priority as AnnouncementInput['priority'];}
function eligible(row:Row,scope:ScopeSnapshot):string[] {return eligibleRecipients(scope,audience(row),ids(row));}
function manager(row:Row,actor:CurrentActorContext,scope:ScopeSnapshot):boolean {return adminRole(actor.role)||(row.authorMembershipId===actor.membershipId&&canTarget(scope,actor,audience(row),ids(row),priority(row)));}
function access(row:Row,actor:CurrentActorContext,scope:ScopeSnapshot):boolean {return manager(row,actor,scope)||(!!row.publishedAt&&row.recipients.some(r=>r.membershipId===actor.membershipId)&&eligible(row,scope).includes(actor.membershipId));}
function view(row:Row,actor:CurrentActorContext,scope:ScopeSnapshot,now:Date):AnnouncementView {
 const manage=manager(row,actor,scope), recipient=row.recipients.find(r=>r.membershipId===actor.membershipId), current=eligible(row,scope).includes(actor.membershipId), status=effectiveStatus(row.status as AnnouncementStatus,row.expiresAt,now);
 // Audience IDs of other employees are administrative information, not feed content.
 return {id:row.id,tenantId:row.tenantId,authorMembershipId:row.authorMembershipId,title:row.title,body:row.body,priority:priority(row),audience:audience(row),targetIds:manage?ids(row):[],mandatory:row.mandatory,scheduledAt:iso(row.scheduledAt),expiresAt:iso(row.expiresAt),acknowledgementDueAt:iso(row.acknowledgementDueAt),publishedAt:iso(row.publishedAt),createdAt:row.createdAt.toISOString(),updatedAt:row.updatedAt.toISOString(),version:row.version,status,acknowledgedAt:iso(recipient?.acknowledgedAt??null),canAcknowledge:acknowledgementAllowed(status,current,!!recipient)&&!recipient?.acknowledgedAt,canManage:manage,acknowledgementOverdue:!!(recipient&&current&&row.mandatory&&!recipient.acknowledgedAt&&row.acknowledgementDueAt&&row.acknowledgementDueAt<=now)};
}
function fields(v:AnnouncementInput){return {title:v.title,body:v.body,priority:v.priority,audience:v.audience,mandatory:v.mandatory,scheduledAt:v.scheduledAt?new Date(v.scheduledAt):null,expiresAt:v.expiresAt?new Date(v.expiresAt):null,acknowledgementDueAt:v.acknowledgementDueAt?new Date(v.acknowledgementDueAt):null};}
function targetRows(v:AnnouncementInput,tenantId:string,announcementId:string){return v.targetIds.map(id=>({tenantId,announcementId,departmentId:v.audience==='department'?id:null,teamId:v.audience==='team'?id:null,membershipId:v.audience==='employee'?id:null}));}

@Injectable()
export class AnnouncementsService implements OnModuleInit,OnModuleDestroy {
 private timer:ReturnType<typeof setInterval>|undefined;
 private ticking=false; private stopping=false; private running:Promise<void>|undefined;
 private readonly logger=new Logger(AnnouncementsService.name);
 constructor(private readonly prisma:PrismaService,private readonly rbac:RbacService,private readonly audit:AuditService){}
 onModuleInit(){this.timer=setInterval(()=>{if(!this.ticking&&!this.stopping)this.running=this.tick();},10000);}
 async onModuleDestroy(){this.stopping=true;if(this.timer)clearInterval(this.timer);await this.running;}
 private run<T>(actor:ActorContext,fn:(tx:Prisma.TransactionClient,a:CurrentActorContext,s:ScopeSnapshot)=>Promise<T>):Promise<T>{return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{const a=await this.rbac.currentActor(tx,actor);return fn(tx,a,await loadScope(tx,a.tenantId));});}
 private async row(tx:Prisma.TransactionClient,a:CurrentActorContext,id:string):Promise<Row>{const r=await tx.announcement.findFirst({where:{tenantId:a.tenantId,id:idValue(id)},include});if(!r)throw new NotFoundException('Announcement not found');return r;}
 options(actor:ActorContext){return this.run(actor,async(_tx,a,s)=>scopeOptions(s,a));}
 list(actor:ActorContext,cursor:unknown,limit:unknown):Promise<AnnouncementPage>{const start=input(()=>pageCursor(cursor)),take=input(()=>pageLimit(limit));return this.run(actor,async(tx,a,s)=>{
  const items:AnnouncementView[]=[];let position=start;const now=new Date();let more=false;
  while(true){const rows=await tx.announcement.findMany({where:{tenantId:a.tenantId,AND:[...(position?[{OR:[{createdAt:{lt:position.createdAt}},{createdAt:position.createdAt,id:{lt:position.id}}]}]:[]),...(adminRole(a.role)?[]:[{OR:[{authorMembershipId:a.membershipId},{publishedAt:{not:null},recipients:{some:{tenantId:a.tenantId,membershipId:a.membershipId}}}]}])]},include,orderBy:[{createdAt:'desc'},{id:'desc'}],take:50});
   for(const r of rows){if(!access(r,a,s))continue;if(items.length===take){more=true;break;}items.push(view(r,a,s,now));}
   if(more||rows.length<50)break;position=rows[rows.length-1]!;
  }
  const last=items.at(-1);return {tenantId:a.tenantId,items,nextCursor:more&&last?cursorFor({id:last.id,createdAt:new Date(last.createdAt)}):null};
 });}
 get(actor:ActorContext,id:string){return this.run(actor,async(tx,a,s)=>{const r=await this.row(tx,a,id);if(!access(r,a,s))throw new NotFoundException('Announcement not found');return view(r,a,s,new Date());});}
 create(actor:ActorContext,raw:unknown){const v=input(()=>parseAnnouncement(raw));return this.run(actor,async(tx,a,s)=>{
  if(!canTarget(s,a,v.audience,v.targetIds,v.priority))throw new ForbiddenException('Audience is outside your publication scope');
  const r=await tx.announcement.create({data:{tenantId:a.tenantId,authorMembershipId:a.membershipId,...fields(v),status:'draft'}});
  if(v.targetIds.length)await tx.announcementTarget.createMany({data:targetRows(v,a.tenantId,r.id)});
  await this.audit.record(tx,a,AuditAction.AnnouncementCreated,r.id);
  return view(await this.row(tx,a,r.id),a,s,new Date());
 });}
 edit(actor:ActorContext,id:string,raw:unknown){const x=input(()=>objectValue(raw)),v=input(()=>parseAnnouncement(x)),version=input(()=>versionValue(x.version));return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id);if(!manager(r,a,s))throw new NotFoundException('Announcement not found');
  if(r.version!==version||r.status!=='draft')throw new ConflictException('Only the current draft may be edited');
  if(!canTarget(s,a,v.audience,v.targetIds,v.priority))throw new ForbiddenException('Audience is outside your publication scope');
  await tx.announcement.update({where:{id:r.id,tenantId:a.tenantId},data:{...fields(v),version:{increment:1}}});
  await tx.announcementTarget.deleteMany({where:{tenantId:a.tenantId,announcementId:r.id}});
  if(v.targetIds.length)await tx.announcementTarget.createMany({data:targetRows(v,a.tenantId,r.id)});
  await this.audit.record(tx,a,AuditAction.AnnouncementEdited,r.id);
  return view(await this.row(tx,a,r.id),a,s,new Date());
 });}
 private async publish(tx:Prisma.TransactionClient,a:CurrentActorContext,s:ScopeSnapshot,r:Row,now:Date){
  if(!canTarget(s,a,audience(r),ids(r),priority(r)))throw new ForbiddenException('Publication scope is no longer authorized');
  if(r.expiresAt&&r.expiresAt<=now)throw new BadRequestException('Expiration must follow publication');
  if(r.status==='draft'&&r.acknowledgementDueAt&&r.acknowledgementDueAt<=now)throw new BadRequestException('Acknowledgement deadline must follow publication');
  const recipients=eligible(r,s);if(!recipients.length)throw new BadRequestException('No eligible recipients');
  await tx.announcementRecipient.createMany({data:recipients.map(membershipId=>({tenantId:a.tenantId,announcementId:r.id,membershipId}))});
  await tx.announcement.update({where:{id:r.id,tenantId:a.tenantId},data:{status:'published',publishedAt:now,version:{increment:1}}});
  await enqueueAnnouncementNotifications(tx,a.tenantId,r.id,recipients);
  await this.audit.record(tx,a,AuditAction.AnnouncementPublished,r.id,{recipientCount:String(recipients.length)});
 }
 command(actor:ActorContext,id:string,raw:unknown){const x=input(()=>objectValue(raw));const action=x.action as AnnouncementAction;if(!['publish','schedule','archive','cancel','acknowledge'].includes(action))throw new BadRequestException('Invalid announcement action');const version=action==='acknowledge'?null:input(()=>versionValue(x.version));return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id),now=new Date(),status=effectiveStatus(r.status as AnnouncementStatus,r.expiresAt,now);
  if(action==='acknowledge'){
   const recipient=r.recipients.find(x=>x.membershipId===a.membershipId);
   if(!recipient||!eligible(r,s).includes(a.membershipId)||!r.publishedAt)throw new NotFoundException('Announcement not found');
   if(recipient.acknowledgedAt)return view(r,a,s,now);
   if(!acknowledgementAllowed(status,true,true))throw new ConflictException('Announcement is not accepting acknowledgements');
   const changed=await tx.announcementRecipient.updateMany({where:{tenantId:a.tenantId,announcementId:r.id,membershipId:a.membershipId,acknowledgedAt:null},data:{acknowledgedAt:now}});
   if(changed.count)await this.audit.record(tx,a,AuditAction.AnnouncementAcknowledged,r.id);
  }else{
   if(!manager(r,a,s))throw new NotFoundException('Announcement not found');
   if(r.version!==version||!transitionAllowed(status,action))throw new ConflictException('Announcement changed or action is no longer allowed');
   if(action==='publish')await this.publish(tx,a,s,r,now);
   else if(action==='schedule'){
    if(r.authorMembershipId!==a.membershipId)throw new ForbiddenException('Only the original author may schedule a draft');
    if(!r.scheduledAt||r.scheduledAt<=now)throw new BadRequestException('Choose a future publication time');
    if(!canTarget(s,a,audience(r),ids(r),priority(r)))throw new ForbiddenException('Publication scope is no longer authorized');
    await tx.announcement.update({where:{id:r.id,tenantId:a.tenantId},data:{status:'scheduled',version:{increment:1}}});
    await this.audit.record(tx,a,AuditAction.AnnouncementScheduled,r.id);
   }else{
    await tx.announcement.update({where:{id:r.id,tenantId:a.tenantId},data:{status:action==='archive'?'archived':'cancelled',version:{increment:1}}});
    await this.audit.record(tx,a,action==='archive'?AuditAction.AnnouncementArchived:AuditAction.AnnouncementCancelled,r.id);
   }
  }
  return view(await this.row(tx,a,r.id),a,s,now);
 });}
 report(actor:ActorContext,id:string):Promise<AnnouncementReport>{return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id);if(!manager(r,a,s))throw new NotFoundException('Announcement not found');
  if(!r.publishedAt)throw new ConflictException('Announcement has not been published');
  const current=new Set(eligible(r,s));
  const recipients=r.recipients.filter(x=>adminRole(a.role)||current.has(x.membershipId)).map(x=>({membershipId:x.membershipId,acknowledgedAt:iso(x.acknowledgedAt),currentlyEligible:current.has(x.membershipId)})).sort((x,y)=>x.membershipId.localeCompare(y.membershipId));
  const acknowledgedCount=recipients.filter(x=>x.acknowledgedAt).length;
  return {tenantId:a.tenantId,announcementId:r.id,recipientCount:recipients.length,acknowledgedCount,pendingCount:recipients.length-acknowledgedCount,recipients};
 });}
 /** System worker uses trusted organization IDs and the same tenant lock and author recheck.
  * Exposed only to internal scheduler/test harness, never a controller. */
 async processTenant(tenantId:string):Promise<void>{await this.prisma.transactionWithTenant(tenantId,async tx=>{
  await this.rbac.lockTenant(tx,tenantId);const now=new Date();
  const org=await tx.organization.findUnique({where:{id:tenantId},select:{status:true}});if(org?.status!=='active')return;
  const due=await tx.announcement.findMany({where:{tenantId,OR:[{status:'scheduled',scheduledAt:{lte:now}},{status:'published',expiresAt:{lte:now}}]},orderBy:[{createdAt:'asc'},{id:'asc'}],include,take:20});
  if(!due.length)return;const scope=await loadScope(tx,tenantId);
  for(const r of due){const author=await tx.membership.findFirst({where:{tenantId,id:r.authorMembershipId},select:{userId:true}});if(!author)throw new Error('Announcement author missing');
   // Audit attribution identifies original author; metadata explicitly distinguishes automated transitions.
   const attribution:ActorContext={tenantId,userId:author.userId,role:'member'};
   if(r.status==='published'){await tx.announcement.update({where:{id:r.id,tenantId},data:{status:'expired',version:{increment:1}}});await this.audit.record(tx,attribution,AuditAction.AnnouncementExpired,r.id,{source:'scheduler'});continue;}
   let a:CurrentActorContext|undefined;
   try{a=await this.rbac.currentActor(tx,attribution);}catch(e){if(!(e instanceof ForbiddenException))throw e;}
   if(r.acknowledgementDueAt&&r.acknowledgementDueAt<=now){
    await tx.announcement.update({where:{id:r.id,tenantId},data:{status:'cancelled',version:{increment:1}}});
    await this.audit.record(tx,attribution,AuditAction.AnnouncementCancelled,r.id,{source:'scheduler',reason:'acknowledgement_deadline_elapsed'});
    continue;
   }
   if(!a||!canTarget(scope,a,audience(r),ids(r),priority(r))||!eligible(r,scope).length||(r.expiresAt&&r.expiresAt<=now)){
    await tx.announcement.update({where:{id:r.id,tenantId},data:{status:'cancelled',version:{increment:1}}});await this.audit.record(tx,attribution,AuditAction.AnnouncementCancelled,r.id,{source:'scheduler',reason:'publication_ineligible'});continue;
   }
   await this.publish(tx,a,scope,r,now);
  }
 });}
 private async tick(){this.ticking=true;try{let after:string|undefined;while(!this.stopping){const orgs:{id:string}[]=await this.prisma.organization.findMany({where:{status:'active',...(after?{id:{gt:after}}:{})},select:{id:true},orderBy:{id:'asc'},take:50});for(const org of orgs){if(this.stopping)break;try{await this.processTenant(org.id);}catch{this.logger.warn('Announcement scheduler tenant batch failed; will retry');}}if(orgs.length<50)break;after=orgs.at(-1)!.id;}}catch{this.logger.warn('Announcement scheduler scan failed; will retry');}finally{this.ticking=false;}}
}
