/** Not auto-discovered. Bind to the latest O-08R centralized database safety
 * helper and fresh isolated fixtures before calling. No environment fallback. */
import assert from 'node:assert/strict';
import type {AnnouncementInput} from '@motionexai/contracts';
import type {ActorContext} from '../../auth/rbac.service';
import type {AnnouncementsService} from '../announcements.service';
export interface AnnouncementFixtures {
 owner:ActorContext;manager:ActorContext;member:ActorContext;other:ActorContext;foreign:ActorContext;
 memberId:string;otherId:string;departmentId:string;teamId:string;foreignDepartmentId:string;
 /** Must invoke actual accepted O-08R safety guard against the connected runtime
  * and migration DBs before any writes; fixture creation is subject to it too. */
 verifyIsolation:()=>Promise<void>;
 /** Fixture-controlled mutations through accepted organization APIs. */
 suspendMember:()=>Promise<void>;reactivateMember:()=>Promise<void>;removeDepartmentMember:()=>Promise<void>;restoreDepartmentMember:()=>Promise<void>;
 notificationCountForAnnouncement:(announcementId:string)=>Promise<number>;
 cancellationAuditMetadata:(announcementId:string)=>Promise<string|null>;
}
const status=(n:number)=>(e:unknown)=>!!e&&typeof (e as {getStatus?:unknown}).getStatus==='function'&&(e as {getStatus:()=>number}).getStatus()===n;
export async function runAnnouncementAcceptance(s:AnnouncementsService,f:AnnouncementFixtures){
 await f.verifyIsolation();
 assert.notEqual(f.owner.tenantId,f.foreign.tenantId);
 const base:AnnouncementInput={title:'Isolated acceptance',body:'Audience and acknowledgement verification',priority:'normal',audience:'organization',targetIds:[],mandatory:true,scheduledAt:null,expiresAt:null,acknowledgementDueAt:null};
 await assert.rejects(s.create(f.member,base),status(403));
 await assert.rejects(s.create(f.manager,base),status(403));
 await assert.rejects(s.create(f.owner,{...base,audience:'department',targetIds:[f.foreignDepartmentId]}),status(403));
 const draft=await s.create(f.owner,base);
 await assert.rejects(s.get(f.member,draft.id),status(404));
 const outcomes=await Promise.allSettled([s.command(f.owner,draft.id,{action:'publish',version:draft.version}),s.command(f.owner,draft.id,{action:'publish',version:draft.version})]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 const pub=await s.get(f.member,draft.id);assert.equal(pub.status,'published');
 const ack=await Promise.all([s.command(f.member,draft.id,{action:'acknowledge'}),s.command(f.member,draft.id,{action:'acknowledge'})]);assert.ok(ack[0].acknowledgedAt);assert.equal(ack[0].acknowledgedAt,ack[1].acknowledgedAt);
 const report=await s.report(f.owner,draft.id);assert.equal(report.recipients.filter(r=>r.membershipId===f.memberId&&r.acknowledgedAt).length,1);assert.equal(report.acknowledgedCount+report.pendingCount,report.recipientCount);
 await assert.rejects(s.edit(f.owner,draft.id,{...base,version:pub.version}),status(409));await assert.rejects(s.get(f.foreign,draft.id),status(404));await assert.rejects(s.report(f.member,draft.id),status(404));
 const dept=await s.create(f.manager,{...base,audience:'department',targetIds:[f.departmentId]});await s.command(f.manager,dept.id,{action:'publish',version:dept.version});assert.equal((await s.get(f.member,dept.id)).status,'published');await assert.rejects(s.get(f.other,dept.id),status(404));
 await f.removeDepartmentMember();try{await assert.rejects(s.get(f.member,dept.id),status(404));assert.ok(!(await s.report(f.manager,dept.id)).recipients.some(r=>r.membershipId===f.memberId));}finally{await f.restoreDepartmentMember();}
 await f.suspendMember();try{await assert.rejects(s.get(f.member,draft.id),status(403));}finally{await f.reactivateMember();}
 const team=await s.create(f.owner,{...base,audience:'team',targetIds:[f.teamId]});await s.command(f.owner,team.id,{action:'publish',version:team.version});
 const direct=await s.create(f.owner,{...base,audience:'employee',targetIds:[f.memberId]});await s.command(f.owner,direct.id,{action:'publish',version:direct.version});await assert.rejects(s.get(f.other,direct.id),status(404));
 const scheduled=await s.create(f.owner,{...base,audience:'employee',targetIds:[f.memberId],scheduledAt:new Date(Date.now()+2500).toISOString()});await s.command(f.owner,scheduled.id,{action:'schedule',version:scheduled.version});await assert.rejects(s.get(f.member,scheduled.id),status(404));
 await new Promise(resolve=>setTimeout(resolve,2600));await s.processTenant(f.owner.tenantId);await s.processTenant(f.owner.tenantId);assert.equal((await s.get(f.member,scheduled.id)).status,'published');assert.equal((await s.report(f.owner,scheduled.id)).recipientCount,1);
 const delayedAt=Date.now(),delayed=await s.create(f.owner,{...base,audience:'employee',targetIds:[f.memberId],scheduledAt:new Date(delayedAt+1500).toISOString(),acknowledgementDueAt:new Date(delayedAt+3000).toISOString()});await s.command(f.owner,delayed.id,{action:'schedule',version:delayed.version});await new Promise(resolve=>setTimeout(resolve,3500));await s.processTenant(f.owner.tenantId);await s.processTenant(f.owner.tenantId);assert.equal((await s.get(f.owner,delayed.id)).status,'cancelled');assert.equal(await f.notificationCountForAnnouncement(delayed.id),0);const cancellation=await f.cancellationAuditMetadata(delayed.id);assert.ok(cancellation);assert.equal((JSON.parse(cancellation!) as Record<string,string>).reason,'acknowledgement_deadline_elapsed');
 const first=await s.list(f.owner,undefined,'1');assert.equal(first.items.length,1);assert.ok(first.nextCursor);const next=await s.list(f.owner,first.nextCursor,'1');assert.notEqual(first.items[0].id,next.items[0].id);
}
