import type { Prisma } from '@prisma/client';
import type { AnnouncementAudience, NotificationView } from '@motionexai/contracts';
import type { CurrentActorContext } from '../auth/rbac.service';
import {loadScope} from '../announcements/scope';
import type {ScopeSnapshot} from '../announcements/policy';
import {announcementVisible,taskNotificationVisible,assigneeKinds} from './enterprise-policy';
import {taskAccess} from './enterprise-intents';

type TargetRow={kind:string;announcementId:string|null;taskId:string|null};
const announcementSelect=(a:CurrentActorContext)=>({id:true,tenantId:true,audience:true,publishedAt:true,targets:{where:{tenantId:a.tenantId},select:{departmentId:true,teamId:true,membershipId:true}},recipients:{where:{tenantId:a.tenantId,membershipId:a.membershipId},select:{membershipId:true}}} as const);
const taskSelect={id:true,tenantId:true,assigneeMembershipId:true,departmentId:true,teamId:true,status:true,requiresApproval:true} as const;
type AnnouncementMetadata=Prisma.AnnouncementGetPayload<{select:ReturnType<typeof announcementSelect>}>;
type TaskMetadata=Prisma.WorkTaskGetPayload<{select:typeof taskSelect}>;
function announcementAccess(scope:ScopeSnapshot,a:CurrentActorContext,row:AnnouncementMetadata){
 return row.tenantId===a.tenantId&&announcementVisible(scope,a.membershipId,row.audience as AnnouncementAudience,row.targets.map(t=>(t.departmentId??t.teamId??t.membershipId)!),row.recipients.some(r=>r.membershipId===a.membershipId),!!row.publishedAt);
}
function taskAccessAllowed(scope:ScopeSnapshot,a:CurrentActorContext,row:TaskMetadata,kind:string){return row.tenantId===a.tenantId&&taskNotificationVisible(scope,a,taskAccess(row),kind);}
export async function enterpriseTarget(tx:Prisma.TransactionClient,a:CurrentActorContext,row:TargetRow,scope?:ScopeSnapshot):Promise<NotificationView['target']|null>{
 const currentScope=scope??await loadScope(tx,a.tenantId);
 if(row.kind==='announcement_published'&&row.announcementId){const announcement=await tx.announcement.findFirst({where:{tenantId:a.tenantId,id:row.announcementId},select:announcementSelect(a)});if(announcement&&announcementAccess(currentScope,a,announcement))return {type:'announcement',announcementId:announcement.id};}
 if(row.taskId){const task=await tx.workTask.findFirst({where:{tenantId:a.tenantId,id:row.taskId},select:taskSelect});if(task&&taskAccessAllowed(currentScope,a,task,row.kind))return {type:'task',taskId:task.id};}
 return null;
}

/**
 * Resource authorization is compiled into the notification count/page predicates.
 * The query touches at most the requested inbox page; it never enumerates resources
 * from an unbounded historical notification set. Scope is the current active
 * membership/assignment snapshot already used by domain authorization.
 */
export function enterpriseFilters(a:CurrentActorContext,scope:ScopeSnapshot):Prisma.NotificationJobWhereInput[]{
 const activeIds=scope.members.map(m=>m.id);
 const departmentContainsActor= (membershipId:string)=>({tenantId:a.tenantId,status:'active',OR:[
  {members:{some:{tenantId:a.tenantId,membershipId}}},
  {managers:{some:{tenantId:a.tenantId,membershipId,membership:{is:{tenantId:a.tenantId,status:'active',role:'manager'}}}}},
 ]});
 const teamContainsActor=(membershipId:string)=>({tenantId:a.tenantId,status:'active',department:{is:{tenantId:a.tenantId,status:'active'}},OR:[
  {members:{some:{tenantId:a.tenantId,membershipId}}},
  {managers:{some:{tenantId:a.tenantId,membershipId,membership:{is:{tenantId:a.tenantId,status:'active',role:'manager'}}}}},
 ]});
 const announcementBase={tenantId:a.tenantId,publishedAt:{not:null},recipients:{some:{tenantId:a.tenantId,membershipId:a.membershipId}}};
 const announcementAudience:Prisma.AnnouncementWhereInput={OR:[
  {audience:'organization'},
  {audience:'employee',targets:{some:{tenantId:a.tenantId,membershipId:a.membershipId}}},
  {audience:'department',targets:{some:{tenantId:a.tenantId,department:{is:departmentContainsActor(a.membershipId)}}}},
  {audience:'team',targets:{some:{tenantId:a.tenantId,team:{is:teamContainsActor(a.membershipId)}}}},
 ]};

 const eligibleAssignee:Prisma.WorkTaskWhereInput={OR:[
  {departmentId:null,teamId:null,assigneeMembershipId:{in:activeIds}},
  ...scope.departments.map(d=>({departmentId:d.id,teamId:null,assigneeMembershipId:{in:d.members}})),
  ...scope.teams.map(t=>({departmentId:t.departmentId,teamId:t.id,assigneeMembershipId:{in:t.members}})),
 ]};
 const taskAssignee:Prisma.WorkTaskWhereInput= a.role==='owner'||a.role==='admin'
  ? {assigneeMembershipId:a.membershipId}
  : {AND:[eligibleAssignee,{assigneeMembershipId:a.membershipId}]};
 const taskReviews:Prisma.WorkTaskWhereInput= a.role==='owner'||a.role==='admin'
  ? {assigneeMembershipId:{not:a.membershipId}}
  : {AND:[eligibleAssignee,{assigneeMembershipId:{not:a.membershipId}},{assignee:{is:{tenantId:a.tenantId,status:'active',role:'member'}}},{OR:[
    {teamId:{in:scope.teams.filter(t=>t.managers.includes(a.membershipId)).map(t=>t.id)}},
    {teamId:null,departmentId:{in:scope.departments.filter(d=>d.managers.includes(a.membershipId)).map(d=>d.id)}},
  ]}]};
 return [
  {kind:'announcement_published',announcement:{is:{AND:[announcementBase,announcementAudience]}}},
  {kind:{in:assigneeKinds},task:{is:taskAssignee}},
  {kind:'task_submitted',task:{is:taskReviews}},
 ];
}
