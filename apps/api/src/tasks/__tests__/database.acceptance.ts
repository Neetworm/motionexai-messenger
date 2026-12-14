/** Not auto-discovered. Must be wired to actual O-08R centralized DB safety
 * helper and fresh isolated test fixtures. No development database fallback. */
import assert from 'node:assert/strict';
import type {TaskInput} from '@motionexai/contracts';
import type {ActorContext} from '../../auth/rbac.service';
import type {TasksService} from '../tasks.service';
export interface TaskFixtures {
 owner:ActorContext;admin:ActorContext;manager:ActorContext;member:ActorContext;other:ActorContext;foreign:ActorContext;
 ownerId:string;memberId:string;otherId:string;departmentId:string;teamId:string;foreignMembershipId:string;
 verifyIsolation:()=>Promise<void>;suspendMember:()=>Promise<void>;reactivateMember:()=>Promise<void>;removeDepartmentMember:()=>Promise<void>;restoreDepartmentMember:()=>Promise<void>;
}
const status=(n:number)=>(e:unknown)=>!!e&&typeof (e as {getStatus?:unknown}).getStatus==='function'&&(e as {getStatus:()=>number}).getStatus()===n;
export async function runTaskAcceptance(s:TasksService,f:TaskFixtures){
 await f.verifyIsolation();assert.notEqual(f.owner.tenantId,f.foreign.tenantId);
 const base:TaskInput={title:'Isolated task',description:'Lifecycle verification',assigneeMembershipId:f.memberId,departmentId:f.departmentId,teamId:null,priority:'high',dueAt:new Date(Date.now()-1000).toISOString(),requiresApproval:true};
 await assert.rejects(s.create(f.member,base),status(403));await assert.rejects(s.create(f.manager,{...base,departmentId:null}),status(403));await assert.rejects(s.create(f.manager,{...base,assigneeMembershipId:f.otherId}),status(403));await assert.rejects(s.create(f.owner,{...base,assigneeMembershipId:f.foreignMembershipId}),status(403));
 const r=await s.create(f.manager,base);assert.equal(r.status,'open');assert.equal(r.overdue,true);await assert.rejects(s.get(f.other,r.id),status(404));await assert.rejects(s.get(f.foreign,r.id),status(404));await assert.rejects(s.history(f.other,r.id,undefined,'20'),status(404));
 await assert.rejects(s.command(f.member,r.id,{action:'approve',version:r.version}),status(403));await assert.rejects(s.command(f.manager,r.id,{action:'start',version:r.version}),status(403));
 const race=await Promise.allSettled([s.command(f.member,r.id,{action:'start',version:r.version}),s.command(f.member,r.id,{action:'start',version:r.version})]);assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 let current=await s.get(f.member,r.id);assert.equal(current.status,'in_progress');await assert.rejects(s.command(f.member,r.id,{action:'complete',version:current.version}),status(403));current=await s.command(f.member,r.id,{action:'submit',version:current.version});assert.equal(current.status,'submitted');
 await assert.rejects(s.edit(f.owner,r.id,{...base,version:current.version}),status(409));await assert.rejects(s.command(f.member,r.id,{action:'approve',version:current.version}),status(403));current=await s.command(f.manager,r.id,{action:'reject',version:current.version});assert.equal(current.status,'in_progress');current=await s.command(f.member,r.id,{action:'submit',version:current.version});current=await s.command(f.manager,r.id,{action:'approve',version:current.version});assert.equal(current.status,'completed');assert.equal(current.overdue,false);
 const hist=await s.history(f.owner,r.id,undefined,'50');assert.equal(hist.items.length,current.version);assert.equal(hist.items[0].action,'approved');assert.equal(new Set(hist.items.map(x=>x.version)).size,hist.items.length);
 const self=await s.create(f.owner,{...base,departmentId:null,assigneeMembershipId:f.ownerId});let mine=await s.command(f.owner,self.id,{action:'start',version:self.version});mine=await s.command(f.owner,self.id,{action:'submit',version:mine.version});await assert.rejects(s.command(f.owner,self.id,{action:'approve',version:mine.version}),status(403));await s.command(f.admin,self.id,{action:'approve',version:mine.version});
 const direct=await s.create(f.owner,{...base,requiresApproval:false});let work=await s.command(f.member,direct.id,{action:'start',version:direct.version});await assert.rejects(s.edit(f.owner,direct.id,{...base,version:work.version}),status(409));work=await s.command(f.member,direct.id,{action:'complete',version:work.version});assert.equal(work.status,'completed');
 const reassign=await s.create(f.owner,{...base});const start=await s.command(f.member,reassign.id,{action:'start',version:reassign.version});const changed=await s.edit(f.owner,reassign.id,{...base,assigneeMembershipId:f.otherId,departmentId:null,version:start.version});assert.equal(changed.status,'open');await assert.rejects(s.get(f.member,reassign.id),status(404));assert.equal((await s.history(f.owner,reassign.id,undefined,'20')).items[0].action,'reassigned');await s.command(f.owner,reassign.id,{action:'cancel',version:changed.version});
 const scoped=await s.create(f.owner,base);await f.removeDepartmentMember();try{await assert.rejects(s.get(f.member,scoped.id),status(404));await assert.rejects(s.get(f.manager,scoped.id),status(404));assert.equal((await s.get(f.owner,scoped.id)).status,'open');}finally{await f.restoreDepartmentMember();}
 await f.suspendMember();try{await assert.rejects(s.create(f.owner,base),status(403));await assert.rejects(s.get(f.member,scoped.id),status(403));}finally{await f.reactivateMember();}
 const first=await s.list(f.owner,{status:'completed',priority:'high',limit:'1',sort:'newest'});assert.equal(first.items.length,1);assert.ok(first.nextCursor);const next=await s.list(f.owner,{status:'completed',priority:'high',limit:'1',sort:'newest',cursor:first.nextCursor});assert.notEqual(first.items[0].id,next.items[0].id);assert.ok(next.items.every(r=>r.status==='completed'&&r.priority==='high'));
}
