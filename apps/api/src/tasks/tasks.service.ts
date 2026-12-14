import {BadRequestException,ConflictException,ForbiddenException,Injectable,NotFoundException} from '@nestjs/common';
import type {Prisma,WorkTask} from '@prisma/client';
import {AuditAction,type AuditActionValue,type TaskAction,type TaskStatus,type TaskInput,type TaskView,type TaskPage,type TaskOptions,type TaskHistoryAction,type TaskHistoryPage,type TaskHistoryEntry} from '@motionexai/contracts';
import {PrismaService} from '../database/prisma.service';
import {RbacService,type ActorContext,type CurrentActorContext} from '../auth/rbac.service';
import {AuditService} from '../auth/audit.service';
import {enqueueTaskNotifications} from '../notifications/enterprise-intents';
import {loadScope,scopeOptions} from './scope';
import {adminRole,manages,managesPerson,canAssign,canManageTask,canReadTask,eligibleAssignee,nextTaskStatus,isOverdue,parseTask,parseTaskFilter,normalizeContext,taskActions,pageCursor,pageLimit,cursorFor,validId,versionValue,objectValue,type ScopeSnapshot,type TaskAccess} from './policy';
const iso=(d:Date|null)=>d?.toISOString()??null;
const status=(r:WorkTask)=>r.status as TaskStatus;
function access(r:WorkTask):TaskAccess{return {assigneeMembershipId:r.assigneeMembershipId,departmentId:r.departmentId,teamId:r.teamId,status:status(r),requiresApproval:r.requiresApproval};}
function input<T>(fn:()=>T):T {try{return fn();}catch(e){throw new BadRequestException(e instanceof Error?e.message:'Invalid input');}}
function idValue(id:unknown):string{if(!validId(id))throw new BadRequestException('Invalid task identifier');return id.toLowerCase();}
function view(r:WorkTask,a:CurrentActorContext,s:ScopeSnapshot,now:Date):TaskView {const t=access(r),manage=canManageTask(s,a,t),eligible=eligibleAssignee(s,t);return {id:r.id,tenantId:r.tenantId,creatorMembershipId:r.creatorMembershipId,assigneeMembershipId:r.assigneeMembershipId,departmentId:r.departmentId,teamId:r.teamId,title:r.title,description:r.description,priority:r.priority as TaskInput['priority'],dueAt:iso(r.dueAt),requiresApproval:r.requiresApproval,status:t.status,version:r.version,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),overdue:isOverdue(t.status,r.dueAt,now),canManage:manage,canEdit:manage&&['open','in_progress'].includes(t.status),allowedActions:taskActions.filter(action=>nextTaskStatus(t,action,a.membershipId,manage,eligible)!==null)};}
function fields(v:TaskInput){return {title:v.title,description:v.description,assigneeMembershipId:v.assigneeMembershipId,departmentId:v.departmentId,teamId:v.teamId,priority:v.priority,dueAt:v.dueAt?new Date(v.dueAt):null,requiresApproval:v.requiresApproval};}
const eventAction:Record<TaskHistoryAction,AuditActionValue>={created:AuditAction.TaskCreated,edited:AuditAction.TaskEdited,reassigned:AuditAction.TaskReassigned,started:AuditAction.TaskStarted,submitted:AuditAction.TaskSubmitted,completed:AuditAction.TaskCompleted,approved:AuditAction.TaskApproved,rejected:AuditAction.TaskRejected,cancelled:AuditAction.TaskCancelled};
const historyAction:Record<TaskAction,TaskHistoryAction>={start:'started',submit:'submitted',complete:'completed',approve:'approved',reject:'rejected',cancel:'cancelled'};

@Injectable()
export class TasksService {
 constructor(private readonly prisma:PrismaService,private readonly rbac:RbacService,private readonly audit:AuditService){}
 private run<T>(actor:ActorContext,fn:(tx:Prisma.TransactionClient,a:CurrentActorContext,s:ScopeSnapshot)=>Promise<T>):Promise<T>{return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{const a=await this.rbac.currentActor(tx,actor);return fn(tx,a,await loadScope(tx,a.tenantId));});}
 private async row(tx:Prisma.TransactionClient,a:CurrentActorContext,id:string):Promise<WorkTask>{const r=await tx.workTask.findFirst({where:{tenantId:a.tenantId,id:idValue(id)}});if(!r)throw new NotFoundException('Task not found');return r;}
 private async record(tx:Prisma.TransactionClient,a:CurrentActorContext,r:WorkTask,action:TaskHistoryAction,details:Record<string,string|boolean|null>,scope:ScopeSnapshot){await tx.workTaskHistory.create({data:{tenantId:a.tenantId,taskId:r.id,actorMembershipId:a.membershipId,version:r.version,action,details}});await this.audit.record(tx,a,eventAction[action],r.id,{version:String(r.version),status:r.status});await enqueueTaskNotifications(tx,r,action,a.membershipId,scope);}
 options(actor:ActorContext):Promise<TaskOptions>{return this.run(actor,async(_tx,a,s)=>{const opt=scopeOptions(s,a),allowed=new Set(opt.membershipIds);return {...opt,scopes:[...s.departments.filter(d=>opt.departmentIds.includes(d.id)).map(d=>({kind:'department' as const,id:d.id,departmentId:null,membershipIds:d.members.filter(id=>allowed.has(id))})),...s.teams.filter(t=>opt.teamIds.includes(t.id)).map(t=>({kind:'team' as const,id:t.id,departmentId:t.departmentId,membershipIds:t.members.filter(id=>allowed.has(id))}))]};});}
 list(actor:ActorContext,raw:unknown):Promise<TaskPage>{const f=input(()=>parseTaskFilter(raw)),start=input(()=>pageCursor(f.cursor));return this.run(actor,async(tx,a,s)=>{
  const now=new Date(),items:TaskView[]=[];let position=start,more=false;const direction=f.sort==='newest'?'desc' as const:'asc' as const;
  const managerScopes=scopeOptions(s,a);
  const filters:Prisma.WorkTaskWhereInput[]=[];
  if(f.status)filters.push({status:f.status});if(f.priority)filters.push({priority:f.priority});if(f.departmentId)filters.push({departmentId:f.departmentId});if(f.assigneeMembershipId)filters.push({assigneeMembershipId:f.assigneeMembershipId});
  if(f.overdue===true)filters.push({dueAt:{lt:now},status:{notIn:['completed','cancelled']}});else if(f.overdue===false)filters.push({OR:[{dueAt:null},{dueAt:{gte:now}},{status:{in:['completed','cancelled']}}]});
  if(f.view==='mine')filters.push({assigneeMembershipId:a.membershipId});
  else if(!adminRole(a.role))filters.push({OR:[...(f.view==='managed'?[]:[{assigneeMembershipId:a.membershipId}]),...(a.role==='manager'?[{teamId:{in:managerScopes.teamIds}},{teamId:null,departmentId:{in:managerScopes.departmentIds}}]:[])]});
  while(true){const cursorFilter:Prisma.WorkTaskWhereInput[]=position?[{OR:[{createdAt:{[direction==='desc'?'lt':'gt']:position.createdAt}},{createdAt:position.createdAt,id:{[direction==='desc'?'lt':'gt']:position.id}}]}]:[];
   const rows:WorkTask[]=await tx.workTask.findMany({where:{tenantId:a.tenantId,AND:[...filters,...cursorFilter]},orderBy:[{createdAt:direction},{id:direction}],take:50});
   for(const r of rows){const t=access(r);if(!canReadTask(s,a,t)||(f.view==='managed'&&!canManageTask(s,a,t)))continue;if(items.length===f.limit){more=true;break;}items.push(view(r,a,s,now));}
   if(more||rows.length<50)break;position=rows[rows.length-1]!;
  }
  const last=items.at(-1);return {tenantId:a.tenantId,items,nextCursor:more&&last?cursorFor({id:last.id,createdAt:new Date(last.createdAt)}):null};
 });}
 get(actor:ActorContext,id:string){return this.run(actor,async(tx,a,s)=>{const r=await this.row(tx,a,id);if(!canReadTask(s,a,access(r)))throw new NotFoundException('Task not found');return view(r,a,s,new Date());});}
 create(actor:ActorContext,raw:unknown){const requested=input(()=>parseTask(raw));return this.run(actor,async(tx,a,s)=>{
  if(!adminRole(a.role)&&a.role!=='manager')throw new ForbiddenException('Task assignment requires management authority');
  const v=input(()=>normalizeContext(s,requested));if(!canAssign(s,a,v))throw new ForbiddenException('Assignee or context outside your authorized scope');
  const r=await tx.workTask.create({data:{tenantId:a.tenantId,creatorMembershipId:a.membershipId,...fields(v),status:'open'}});
  await this.record(tx,a,r,'created',{toStatus:r.status,assigneeMembershipId:r.assigneeMembershipId,dueAt:iso(r.dueAt),departmentId:r.departmentId,teamId:r.teamId,priority:r.priority,requiresApproval:r.requiresApproval},s);
  return view(r,a,s,new Date());
 });}
 edit(actor:ActorContext,id:string,raw:unknown){const x=input(()=>objectValue(raw)),requested=input(()=>parseTask(x)),version=input(()=>versionValue(x.version));return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id);if(!canManageTask(s,a,access(r)))throw new NotFoundException('Task not found');
  if(r.version!==version||!['open','in_progress'].includes(r.status))throw new ConflictException('Task changed or is no longer editable');
  if(r.requiresApproval!==requested.requiresApproval)throw new ConflictException('Approval requirement cannot be changed after creation');
  const v=input(()=>normalizeContext(s,requested));if(!canAssign(s,a,v))throw new ForbiddenException('Assignee or context outside your authorized scope');
  const reassigned=r.assigneeMembershipId!==v.assigneeMembershipId;
  const changed=await tx.workTask.update({where:{id:r.id,tenantId:a.tenantId,version},data:{...fields(v),status:reassigned?'open':r.status,version:{increment:1}}});
  await this.record(tx,a,changed,reassigned?'reassigned':'edited',{fromStatus:r.status,toStatus:changed.status,fromAssignee:r.assigneeMembershipId,toAssignee:changed.assigneeMembershipId,fromDueAt:iso(r.dueAt),toDueAt:iso(changed.dueAt),fromDepartment:r.departmentId,toDepartment:changed.departmentId,fromTeam:r.teamId,toTeam:changed.teamId,fromPriority:r.priority,toPriority:changed.priority,titleChanged:r.title!==changed.title,descriptionChanged:r.description!==changed.description},s);
  return view(changed,a,s,new Date());
 });}
 command(actor:ActorContext,id:string,raw:unknown){const x=input(()=>objectValue(raw)),version=input(()=>versionValue(x.version)),action=x.action as TaskAction;if(!taskActions.includes(action))throw new BadRequestException('Invalid task action');return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id),t=access(r),manage=canManageTask(s,a,t),eligible=eligibleAssignee(s,t);if(!canReadTask(s,a,t))throw new NotFoundException('Task not found');
  if(r.version!==version)throw new ConflictException('Task changed; refresh before retrying');
  const next=nextTaskStatus(t,action,a.membershipId,manage,eligible);if(!next)throw new ForbiddenException('Task action is not permitted');
  const changed=await tx.workTask.update({where:{id:r.id,tenantId:a.tenantId,version},data:{status:next,version:{increment:1}}});
  await this.record(tx,a,changed,historyAction[action],{fromStatus:r.status,toStatus:next},s);return view(changed,a,s,new Date());
 });}
 history(actor:ActorContext,id:string,after:unknown,limit:unknown):Promise<TaskHistoryPage>{const take=input(()=>pageLimit(limit));const before=after===undefined?null:input(()=>{if(typeof after!=='string'||!/^\d{1,10}$/.test(after))throw new Error('Invalid history cursor');return versionValue(Number(after));});return this.run(actor,async(tx,a,s)=>{
  const r=await this.row(tx,a,id),t=access(r);if(!canReadTask(s,a,t))throw new NotFoundException('Task not found');const management=canManageTask(s,a,t);
  const rows=await tx.workTaskHistory.findMany({where:{tenantId:a.tenantId,taskId:r.id,...(before?{version:{lt:before}}:{})},orderBy:{version:'desc'},take:take+1});
  const items:TaskHistoryEntry[]=rows.slice(0,take).map(h=>{
   const raw=h.details as Record<string,string|boolean|null>;
   // Historical scope may differ after reassignment. Do not expose old out-of-scope identifiers to a new manager.
   const admin=adminRole(a.role);
   const details=admin?raw:Object.fromEntries(Object.entries(raw).filter(([k,v])=>{
    if(!management)return ['fromStatus','toStatus'].includes(k);
    if(typeof v==='string'&&/assignee/i.test(k))return managesPerson(s,a,v);
    if(typeof v==='string'&&/department/i.test(k))return manages(s,a,'department',v);
    if(typeof v==='string'&&/team/i.test(k))return manages(s,a,'team',v);
    return true;
   }));
   return {id:h.id,actorMembershipId:admin||h.actorMembershipId===a.membershipId||(management&&managesPerson(s,a,h.actorMembershipId))?h.actorMembershipId:null,version:h.version,action:h.action as TaskHistoryAction,details,createdAt:h.createdAt.toISOString()};
  });
  return {tenantId:a.tenantId,taskId:r.id,items,nextVersion:rows.length>take?items.at(-1)!.version:null};
 });}
}
