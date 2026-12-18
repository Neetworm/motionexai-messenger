import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { NotificationJob, Prisma } from '@prisma/client';
import { DEFAULT_NOTIFICATION_PREFERENCES, parseRole, type NotificationKind, type NotificationPage, type NotificationPreferences, type NotificationView } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService,type CurrentActorContext,type ActorContext } from '../auth/rbac.service';
import {enterpriseTarget,enterpriseFilters} from './enterprise-access';
import {loadScope} from '../announcements/scope';
import { conversationEligible } from './notification-intents';
import { parseCursor,parsePreferences,preferenceAllows,uuid } from './policy';
import { spreadsheetRole } from '../spreadsheets/policy';
export type NotificationActor=ActorContext & {sessionId:string};
export type NotificationChange={tenantId:string;userId:string};
@Injectable()
export class NotificationsService implements OnModuleInit,OnModuleDestroy {
 private timer?:NodeJS.Timeout;private running=false;private closed=false;private lastWarn=0;private readonly logger=new Logger(NotificationsService.name);
 private listeners=new Set<(change:NotificationChange)=>void>();
 constructor(private readonly db:PrismaService,private readonly rbac:RbacService){}
 subscribe(listener:(change:NotificationChange)=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
 private changed(change:NotificationChange){for(const fn of this.listeners)try{fn(change);}catch{/* hints never affect durable state */}}
 onModuleInit(){this.timer=setInterval(()=>void this.sweep().catch(()=>this.warn()),2000);this.timer.unref();}
 onModuleDestroy(){this.closed=true;if(this.timer)clearInterval(this.timer);this.listeners.clear();}
 private warn(){if(Date.now()-this.lastWarn>60000){this.lastWarn=Date.now();this.logger.warn('Notification processing will retry; inspect database availability');}}
 private async actor<T>(actor:NotificationActor,fn:(tx:Prisma.TransactionClient,a:CurrentActorContext)=>Promise<T>){return this.db.transactionWithTenant(actor.tenantId,async tx=>{const a=await this.rbac.currentActor(tx,actor);const s=await tx.session.findFirst({where:{id:actor.sessionId,userId:a.userId,currentTenantId:a.tenantId,revokedAt:null,expiresAt:{gt:new Date()}},select:{id:true}});if(!s)throw new ForbiddenException('Active workspace session required');return fn(tx,a);});}
 private async prefs(tx:Prisma.TransactionClient,a:CurrentActorContext):Promise<NotificationPreferences>{const p=await tx.notificationPreference.findUnique({where:{tenantId_membershipId:{tenantId:a.tenantId,membershipId:a.membershipId}}});if(!p)return {...DEFAULT_NOTIFICATION_PREFERENCES};const {directMessages,channelMessages,meetingMessages,meetingInvites,announcements,tasks,spreadsheetShares,spreadsheetChanges,sound,browser}=p;return {directMessages,channelMessages,meetingMessages,meetingInvites,announcements,tasks,spreadsheetShares,spreadsheetChanges,sound,browser};}
 private async target(tx:Prisma.TransactionClient,a:CurrentActorContext,row:NotificationJob,scope?:Awaited<ReturnType<typeof loadScope>>):Promise<NotificationView['target']|null>{
  if(row.tenantId!==a.tenantId||row.membershipId!==a.membershipId)return null;
  if(row.announcementId||row.taskId)return enterpriseTarget(tx,a,row,scope);
  if(row.spreadsheetId)return await spreadsheetRole(tx,a,row.spreadsheetId)?{type:'spreadsheet',spreadsheetId:row.spreadsheetId}:null;
  if(row.messageId){const m=await tx.message.findFirst({where:{tenantId:a.tenantId,id:row.messageId},include:{conversation:true}});if(!m||!await conversationEligible(tx,a,m.conversation))return null;const meeting=m.conversation.kind==='meeting'?await tx.meeting.findFirst({where:{tenantId:a.tenantId,conversationId:m.conversationId},select:{id:true}}):null;return {type:'conversation',conversationId:m.conversationId,messageId:m.id,...(meeting?{meetingId:meeting.id}:{})};}
  if(row.meetingId){const p=await tx.meetingParticipant.findFirst({where:{tenantId:a.tenantId,meetingId:row.meetingId,membershipId:a.membershipId,response:{not:'removed'}},include:{meeting:true}});if(!p||p.meeting.status==='cancelled'||(row.kind==='missed_call'&&p.response!=='missed'))return null;return {type:'meeting',meetingId:p.meetingId};}return null;
 }
 private view(row:NotificationJob,target:NotificationView['target']):NotificationView{return {id:row.id,tenantId:row.tenantId,kind:row.kind as NotificationKind,createdAt:row.createdAt.toISOString(),readAt:row.readAt?.toISOString()??null,target};}
 async list(actor:NotificationActor,cursor?:string,unreadOnly=false):Promise<NotificationPage>{let parsed;try{parsed=parseCursor(cursor);}catch{throw new BadRequestException('Invalid notification cursor');}
  return this.actor(actor,async(tx,a)=>{const own={tenantId:a.tenantId,membershipId:a.membershipId,state:'ready'};
   // Resolve access once per conversation, not once per historical notification.
   const candidates=await tx.conversation.findMany({where:{tenantId:a.tenantId,messages:{some:{notificationJobs:{some:own}}}}});
   const ids:string[]=[];for(const c of candidates)if(await conversationEligible(tx,a,c))ids.push(c.id);
   const meetings={tenantId:a.tenantId,status:{not:'cancelled'}};
   const scope=await loadScope(tx,a.tenantId);const enterprise=enterpriseFilters(a,scope);
   const spreadsheetTarget:Prisma.NotificationJobWhereInput={
    kind:{in:['spreadsheet_shared','spreadsheet_changed']},
    spreadsheet:{is:{tenantId:a.tenantId,OR:[
     {ownerMembershipId:a.membershipId},
     {collaborators:{some:{tenantId:a.tenantId,membershipId:a.membershipId,membership:{is:{status:'active'}}}}},
    ]}},
   };
   const otherTargets:Prisma.NotificationJobWhereInput={OR:[
    {message:{is:{tenantId:a.tenantId,conversationId:{in:ids}}}},
    {kind:'meeting_invite',meeting:{is:{...meetings,participants:{some:{tenantId:a.tenantId,membershipId:a.membershipId,response:{not:'removed'}}}}}},
    {kind:'missed_call',meeting:{is:{...meetings,participants:{some:{tenantId:a.tenantId,membershipId:a.membershipId,response:'missed'}}}}},
    spreadsheetTarget,
   ]};
   const unreadCounts=await Promise.all([...enterprise.map(filter=>tx.notificationJob.count({where:{AND:[own,filter,{readAt:null}]}})),tx.notificationJob.count({where:{AND:[own,otherTargets,{readAt:null}]}})]);
   const unread=unreadCounts.reduce((total,count)=>total+count,0);
   const windowFilters:Prisma.NotificationJobWhereInput[]=[...(unreadOnly?[{readAt:null}]:[]),...(parsed?[{OR:[{createdAt:{lt:parsed.createdAt}},{createdAt:parsed.createdAt,id:{lt:parsed.id}}]}]:[])];
   const orderBy:Prisma.NotificationJobOrderByWithRelationInput[]=[{createdAt:'desc'},{id:'desc'}];
   const groups=await Promise.all([...enterprise.map(filter=>tx.notificationJob.findMany({where:{AND:[own,filter,...windowFilters]},orderBy,take:51})),tx.notificationJob.findMany({where:{AND:[own,otherTargets,...windowFilters]},orderBy,take:51})]);
   const rows=groups.flat().sort((left,right)=>right.createdAt.getTime()-left.createdAt.getTime()||(right.id===left.id?0:right.id>left.id?1:-1)).slice(0,51);
   const items:NotificationView[]=[];for(const row of rows.slice(0,50)){const target=await this.target(tx,a,row,scope);if(target)items.push(this.view(row,target));}
   const last=rows[49];return {tenantId:a.tenantId,items,unread,nextCursor:rows.length>50&&last?`${last.createdAt.toISOString()}|${last.id}`:null,preferences:await this.prefs(tx,a)};});}

 async read(actor:NotificationActor,id:string):Promise<NotificationView>{if(!uuid.test(id))throw new NotFoundException('Notification not found');const result=await this.actor(actor,async(tx,a)=>{const row=await tx.notificationJob.findFirst({where:{id,tenantId:a.tenantId,membershipId:a.membershipId,state:'ready'}});const target=row&&await this.target(tx,a,row);if(!row||!target)throw new NotFoundException('Notification not found');if(!row.readAt){row.readAt=new Date();await tx.notificationJob.updateMany({where:{id,tenantId:a.tenantId,membershipId:a.membershipId,readAt:null},data:{readAt:row.readAt}});}return this.view(row,target);});this.changed(actor);return result;}
 async updatePreferences(actor:NotificationActor,body:unknown){let value;try{value=parsePreferences(body);}catch{throw new BadRequestException('All notification preferences must be boolean');}const preferences=await this.actor(actor,async(tx,a)=>{await tx.notificationPreference.upsert({where:{tenantId_membershipId:{tenantId:a.tenantId,membershipId:a.membershipId}},create:{tenantId:a.tenantId,membershipId:a.membershipId,...value},update:value});return {tenantId:a.tenantId,preferences:value};});this.changed(actor);return preferences;}
 /** Separate processing state, never reads/writes message_outbox.processed_at. */
 async processTenant(tenantId:string){const pending=await this.db.transactionWithTenant(tenantId,tx=>tx.notificationJob.findMany({where:{tenantId,state:'pending',retryAt:{lte:new Date()}},orderBy:[{retryAt:'asc'},{id:'asc'}],take:50,select:{id:true,attempts:true}}));for(const job of pending){if(this.closed)break;try{const change=await this.db.transactionWithTenant(tenantId,async tx=>{await this.rbac.lockTenant(tx,tenantId);const row=await tx.notificationJob.findFirst({where:{tenantId,id:job.id,state:'pending',retryAt:{lte:new Date()}}});if(!row)return null;
  const m=await tx.membership.findFirst({where:{tenantId,id:row.membershipId,status:'active'},select:{id:true,userId:true,role:true}});const org=await tx.organization.findUnique({where:{id:tenantId},select:{status:true}});const role=parseRole(m?.role);const a=m&&role&&org?.status==='active'?{tenantId,userId:m.userId,membershipId:m.id,role}:null;
  const ready=!!a&&preferenceAllows(row.kind as NotificationKind,await this.prefs(tx,a))&&!!await this.target(tx,a,row);
  await tx.notificationJob.updateMany({where:{tenantId,id:row.id,state:'pending'},data:{state:ready?'ready':'suppressed',attempts:{increment:1}}});return ready&&a?{tenantId,userId:a.userId}:null;
 });if(change)this.changed(change);}catch{this.warn();try{await this.db.transactionWithTenant(tenantId,tx=>tx.notificationJob.updateMany({where:{tenantId,id:job.id,state:'pending',attempts:job.attempts},data:{attempts:{increment:1},retryAt:new Date(Date.now()+Math.min(300000,1000*2**Math.min(job.attempts,8))+Math.floor(Math.random()*500))}}));}catch{/* job remains durable */}}}}
 async sweep(){if(this.running||this.closed)return;this.running=true;try{const orgs=await this.db.organization.findMany({where:{status:'active'},select:{id:true}});for(const org of orgs){if(this.closed)break;try{await this.processTenant(org.id);}catch{this.warn();}}}finally{this.running=false;}}
}
