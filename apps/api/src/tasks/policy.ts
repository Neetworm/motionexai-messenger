export interface ScopeEntry {id:string; members:string[]; managers:string[]}
export interface ScopeSnapshot {members:{id:string;role:string}[];departments:ScopeEntry[];teams:(ScopeEntry&{departmentId:string})[]}
export interface ScopeActor {membershipId:string;role:string}
export const adminRole=(role:string)=>role==='owner'||role==='admin';
export const priorities=['low','normal','high','urgent'] as const;
export const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validId(v:unknown):v is string {return typeof v==='string'&&uuidPattern.test(v);}
export function activeScope(scope:ScopeSnapshot,kind:'department'|'team',id:string){return (kind==='department'?scope.departments:scope.teams).find(s=>s.id===id);}
export function manages(scope:ScopeSnapshot,actor:ScopeActor,kind:'department'|'team',id:string){const s=activeScope(scope,kind,id);return !!s&&(adminRole(actor.role)||(actor.role==='manager'&&s.managers.includes(actor.membershipId)));}
export function managesPerson(scope:ScopeSnapshot,actor:ScopeActor,id:string){const m=scope.members.find(x=>x.id===id);return !!m&&(adminRole(actor.role)||(actor.role==='manager'&&m.role==='member'&&[...scope.departments,...scope.teams].some(s=>s.managers.includes(actor.membershipId)&&s.members.includes(id))));}
export function dateValue(v:unknown):Date|null {if(v===null||v===undefined||v==='')return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v))throw new Error('Use an ISO UTC date');const d=new Date(v);if(!Number.isFinite(d.getTime())||d.toISOString()!==v)throw new Error('Invalid date');return d;}
export function pageCursor(v:unknown):{createdAt:Date;id:string}|null {if(v===undefined||v==='')return null;if(typeof v!=='string')throw new Error('Invalid cursor');const [date,id,...extra]=v.split('|');if(extra.length||!validId(id))throw new Error('Invalid cursor');const createdAt=dateValue(date);if(!createdAt)throw new Error('Invalid cursor');return {createdAt,id};}
export function cursorFor(row:{createdAt:Date;id:string}){return `${row.createdAt.toISOString()}|${row.id}`;}
export function textValue(v:unknown,max:number,required=true):string {if(typeof v!=='string'||v.length>max||v.includes('\u0000')||(required&&!v.trim()))throw new Error('Invalid text');return v.trim();}
export function versionValue(v:unknown):number {if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1||v>2147483646)throw new Error('Invalid version');return v;}
export function objectValue(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid request');return v as Record<string,unknown>;}
export function pageLimit(v:unknown):number {if(v===undefined)return 20;if(typeof v!=='string'||!/^\d{1,2}$/.test(v)||Number(v)<1||Number(v)>50)throw new Error('Invalid page limit');return Number(v);}

import type {TaskAction,TaskFilter,TaskInput,TaskPriority,TaskStatus} from '@motionexai/contracts';
export const taskStatuses=['open','in_progress','submitted','completed','cancelled'] as const;
export const taskActions=['start','submit','complete','approve','reject','cancel'] as const;
export const terminal=(status:TaskStatus)=>status==='completed'||status==='cancelled';
export interface TaskAccess {assigneeMembershipId:string;departmentId:string|null;teamId:string|null;status:TaskStatus;requiresApproval:boolean}
function nullableId(v:unknown):string|null {if(v===null||v===undefined||v==='')return null;if(!validId(v))throw new Error('Invalid resource identifier');return v.toLowerCase();}
export function parseTask(v:unknown):TaskInput {const x=objectValue(v),assigneeMembershipId=nullableId(x.assigneeMembershipId);if(!assigneeMembershipId)throw new Error('Select an assignee');if(typeof x.requiresApproval!=='boolean'||!priorities.includes(x.priority as TaskPriority))throw new Error('Invalid priority or approval setting');const dueAt=dateValue(x.dueAt);return {title:textValue(x.title,200),description:textValue(x.description,12000,false),assigneeMembershipId,departmentId:nullableId(x.departmentId),teamId:nullableId(x.teamId),priority:x.priority as TaskPriority,dueAt:dueAt?.toISOString()??null,requiresApproval:x.requiresApproval};}
/** Exact team scope, not inherited department membership; normalize team parent. */
export function normalizeContext(scope:ScopeSnapshot,v:TaskInput):TaskInput {if(v.teamId){const team=scope.teams.find(t=>t.id===v.teamId);if(!team||v.departmentId&&v.departmentId!==team.departmentId)throw new Error('Invalid team or department context');return {...v,departmentId:team.departmentId};}if(v.departmentId&&!activeScope(scope,'department',v.departmentId))throw new Error('Invalid department context');return v;}
export function eligibleAssignee(scope:ScopeSnapshot,task:Pick<TaskAccess,'assigneeMembershipId'|'departmentId'|'teamId'>):boolean {if(!scope.members.some(m=>m.id===task.assigneeMembershipId))return false;if(task.teamId){const team=scope.teams.find(t=>t.id===task.teamId&&t.departmentId===task.departmentId);return !!team&&team.members.includes(task.assigneeMembershipId);}if(task.departmentId)return !!activeScope(scope,'department',task.departmentId)?.members.includes(task.assigneeMembershipId);return true;}
export function canAssign(scope:ScopeSnapshot,actor:ScopeActor,task:Pick<TaskAccess,'assigneeMembershipId'|'departmentId'|'teamId'>):boolean {if(!eligibleAssignee(scope,task))return false;if(adminRole(actor.role))return true;if(actor.role!=='manager'||scope.members.find(m=>m.id===task.assigneeMembershipId)?.role!=='member')return false;return task.teamId?manages(scope,actor,'team',task.teamId):!!task.departmentId&&manages(scope,actor,'department',task.departmentId);}
export function canManageTask(scope:ScopeSnapshot,actor:ScopeActor,task:TaskAccess):boolean {return adminRole(actor.role)||canAssign(scope,actor,task);}
export function canReadTask(scope:ScopeSnapshot,actor:ScopeActor,task:TaskAccess):boolean {return canManageTask(scope,actor,task)||(actor.membershipId===task.assigneeMembershipId&&eligibleAssignee(scope,task));}
export function nextTaskStatus(task:TaskAccess,action:TaskAction,actorId:string,management:boolean,eligible:boolean):TaskStatus|null {
 const own=actorId===task.assigneeMembershipId&&eligible;
 if(terminal(task.status))return null;
 if(action==='cancel')return management?'cancelled':null;
 if(action==='start')return own&&task.status==='open'?'in_progress':null;
 if(action==='submit')return own&&task.status==='in_progress'&&task.requiresApproval?'submitted':null;
 if(action==='complete')return own&&task.status==='in_progress'&&!task.requiresApproval?'completed':null;
 if(action==='approve'||action==='reject')return management&&actorId!==task.assigneeMembershipId&&task.status==='submitted'&&task.requiresApproval?(action==='approve'?'completed':'in_progress'):null;
 return null;
}
export function isOverdue(status:TaskStatus,dueAt:Date|null,now:Date):boolean{return !terminal(status)&&!!dueAt&&dueAt<now;}
export function parseTaskFilter(v:unknown):Required<Pick<TaskFilter,'view'|'sort'|'limit'>>&Omit<TaskFilter,'view'|'sort'|'limit'> {const x=objectValue(v);const view=x.view??'all',sort=x.sort??'newest';if(!['all','mine','managed'].includes(view as string)||!['newest','oldest'].includes(sort as string))throw new Error('Invalid view or sort');if(x.status!==undefined&&!taskStatuses.includes(x.status as TaskStatus))throw new Error('Invalid task status');if(x.priority!==undefined&&!priorities.includes(x.priority as TaskPriority))throw new Error('Invalid priority');if(x.overdue!==undefined&&x.overdue!=='true'&&x.overdue!=='false')throw new Error('Invalid overdue filter');if(x.cursor!==undefined)pageCursor(x.cursor);return {view:view as 'all'|'mine'|'managed',sort:sort as 'newest'|'oldest',limit:pageLimit(x.limit),status:x.status as TaskStatus|undefined,priority:x.priority as TaskPriority|undefined,assigneeMembershipId:nullableId(x.assigneeMembershipId)??undefined,departmentId:nullableId(x.departmentId)??undefined,overdue:x.overdue===undefined?undefined:x.overdue==='true',cursor:x.cursor as string|undefined};}
