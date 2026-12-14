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

import type {AnnouncementAudience, AnnouncementInput, AnnouncementPriority, AnnouncementStatus} from '@motionexai/contracts';
export const announcementPriorities=['normal','important','urgent','critical','emergency'] as const;
export function parseAnnouncement(v:unknown): AnnouncementInput {
 const x=objectValue(v), audience=x.audience as AnnouncementAudience, priority=x.priority as AnnouncementPriority;
 if(!['organization','department','team','employee'].includes(audience)||!announcementPriorities.includes(priority))throw new Error('Invalid audience or priority');
 if(!Array.isArray(x.targetIds)||x.targetIds.length>100||!x.targetIds.every(validId))throw new Error('Invalid targets (maximum 100)');
 const targetIds=[...new Set(x.targetIds.map(id=>id.toLowerCase()))];
 if((audience==='organization')!==(targetIds.length===0))throw new Error('Select a valid audience');
 if(typeof x.mandatory!=='boolean')throw new Error('Specify acknowledgement requirement');
 const scheduledAt=dateValue(x.scheduledAt),expiresAt=dateValue(x.expiresAt),acknowledgementDueAt=dateValue(x.acknowledgementDueAt);
 if(scheduledAt&&expiresAt&&expiresAt<=scheduledAt)throw new Error('Expiration must follow publication');
 if(acknowledgementDueAt&&(!x.mandatory||(scheduledAt&&acknowledgementDueAt<=scheduledAt)||(expiresAt&&acknowledgementDueAt>expiresAt)))throw new Error('Invalid acknowledgement deadline');
 return {title:textValue(x.title,200),body:textValue(x.body,12000),priority,audience,targetIds,mandatory:x.mandatory,scheduledAt:scheduledAt?.toISOString()??null,expiresAt:expiresAt?.toISOString()??null,acknowledgementDueAt:acknowledgementDueAt?.toISOString()??null};
}
export function canTarget(scope:ScopeSnapshot,actor:ScopeActor,audience:AnnouncementAudience,ids:string[],priority:AnnouncementPriority):boolean {
 if((priority==='emergency'||priority==='critical')&&!adminRole(actor.role))return false;
 if(audience==='organization')return adminRole(actor.role)&&ids.length===0;
 if(!ids.length)return false;
 return ids.every(id=>audience==='employee'?managesPerson(scope,actor,id):manages(scope,actor,audience,id));
}
export function eligibleRecipients(scope:ScopeSnapshot,audience:AnnouncementAudience,ids:string[]):string[]{
 const active=new Set(scope.members.map(m=>m.id));
 const candidates=audience==='organization'?[...active]:audience==='employee'?ids:ids.flatMap(id=>activeScope(scope,audience,id)?.members??[]);
 return [...new Set(candidates.filter(id=>active.has(id)))].sort();
}
export function effectiveStatus(status:AnnouncementStatus,expiresAt:Date|null,now:Date):AnnouncementStatus {return status==='published'&&expiresAt&&expiresAt<=now?'expired':status;}
export function acknowledgementAllowed(status:AnnouncementStatus,eligible:boolean,published:boolean):boolean{return status==='published'&&eligible&&published;}
export function transitionAllowed(status:AnnouncementStatus,action:string):boolean {return (status==='draft'&&['publish','schedule','cancel'].includes(action))||(status==='scheduled'&&action==='cancel')||(['published','expired'].includes(status)&&action==='archive');}
