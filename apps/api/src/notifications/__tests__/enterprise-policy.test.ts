import {test} from 'vitest';
import assert from 'node:assert/strict';
import type {Prisma,WorkTask} from '@prisma/client';
import {DEFAULT_NOTIFICATION_PREFERENCES as defaults,type TaskHistoryAction,type TaskNotificationKind} from '@motionexai/contracts';
import {announcementVisible,taskNotificationKind,taskNotificationVisible,taskRecipients,taskEventKey,assigneeKinds} from '../enterprise-policy';
import {enqueueAnnouncementNotifications,enqueueTaskNotifications} from '../enterprise-intents';
import {parsePreferences,preferenceAllows} from '../policy';
import type {ScopeSnapshot,TaskAccess} from '../../tasks/policy';
const scope:ScopeSnapshot={members:[{id:'owner',role:'owner'},{id:'admin',role:'admin'},{id:'manager',role:'manager'},{id:'team-manager',role:'manager'},{id:'outsider-manager',role:'manager'},{id:'employee',role:'member'},{id:'other',role:'member'}],departments:[{id:'d',members:['manager','employee','team-manager'],managers:['manager']}],teams:[{id:'t',departmentId:'d',members:['team-manager','employee'],managers:['team-manager']}]};
const task:TaskAccess={assigneeMembershipId:'employee',departmentId:'d',teamId:null,status:'open',requiresApproval:true};
const actor=(id:string)=>({membershipId:id,role:scope.members.find(x=>x.id===id)?.role??'member'});
test('announcement snapshots and current eligibility are both required',()=>{
 assert.equal(announcementVisible(scope,'employee','organization',[],true,true),true);
 assert.equal(announcementVisible(scope,'other','organization',[],false,true),false);
 assert.equal(announcementVisible(scope,'employee','organization',[],true,false),false);
 assert.equal(announcementVisible(scope,'employee','department',['d'],true,true),true);
 assert.equal(announcementVisible(scope,'other','department',['d'],true,true),false);
 assert.equal(announcementVisible(scope,'employee','team',['t'],true,true),true);
 assert.equal(announcementVisible(scope,'manager','team',['t'],true,true),false);
 assert.equal(announcementVisible(scope,'other','employee',['other'],true,true),true);
});
test('membership revocation and scope transfers hide historical announcement jobs',()=>{
 const removed={...scope,members:scope.members.filter(m=>m.id!=='employee')};
 assert.equal(announcementVisible(removed,'employee','organization',[],true,true),false);
 const transferred={...scope,departments:[{...scope.departments[0],members:['manager']}]};
 assert.equal(announcementVisible(transferred,'employee','department',['d'],true,true),false);
});
test('assignment and reassignment notify only the current eligible assignee, not actor',()=>{
 for(const kind of assigneeKinds)assert.deepEqual(taskRecipients(scope,task,kind,'owner'),['employee']);
 assert.deepEqual(taskRecipients(scope,task,'task_assigned','employee'),[]);
 const next={...task,assigneeMembershipId:'other',departmentId:null};
 assert.deepEqual(taskRecipients(scope,next,'task_reassigned','owner'),['other']);
 assert.equal(taskNotificationVisible(scope,actor('employee'),next,'task_assigned'),false);
 assert.equal(taskNotificationVisible(scope,actor('other'),next,'task_reassigned'),true);
});
test('review submission targets independent reviewers with current exact scope',()=>{
 const submitted={...task,status:'submitted' as const};
 assert.deepEqual(taskRecipients(scope,submitted,'task_submitted','employee'),['owner','admin','manager']);
 assert.deepEqual(taskRecipients(scope,{...submitted,teamId:'t'},'task_submitted','employee'),['owner','admin','team-manager']);
 assert.deepEqual(taskRecipients(scope,{...submitted,assigneeMembershipId:'owner',departmentId:null},'task_submitted','owner'),['admin']);
 const demoted={...scope,members:scope.members.map(m=>m.id==='manager'?{...m,role:'member'}:m)};
 assert.equal(taskNotificationVisible(demoted,actor('manager'),submitted,'task_submitted'),false);
 assert.equal(taskNotificationVisible(scope,actor('outsider-manager'),submitted,'task_submitted'),false);
});
test('task history visibility remains constrained after scope loss or suspension',()=>{
 const transferred={...scope,departments:[{...scope.departments[0],members:['manager']}]};
 assert.equal(taskNotificationVisible(transferred,actor('employee'),task,'task_assigned'),false);
 assert.equal(taskNotificationVisible(transferred,actor('manager'),task,'task_submitted'),false);
 const suspended={...scope,members:scope.members.filter(m=>m.id!=='employee')};
 assert.equal(taskNotificationVisible(suspended,actor('employee'),task,'task_cancelled'),false);
 assert.equal(taskNotificationVisible(scope,actor('employee'),{...task,status:'cancelled'},'task_cancelled'),true);
 assert.equal(taskNotificationVisible(scope,actor('employee'),task,'unknown'),false);
});
test('only requested task lifecycle events map to stable versioned event keys',()=>{
 const expected:Partial<Record<TaskHistoryAction,TaskNotificationKind>>={created:'task_assigned',reassigned:'task_reassigned',submitted:'task_submitted',approved:'task_approved',rejected:'task_rejected',cancelled:'task_cancelled'};
 for(const action of ['created','reassigned','submitted','approved','rejected','cancelled','edited','started','completed'] as const)assert.equal(taskNotificationKind(action),expected[action]??null);
 assert.equal(taskEventKey('task_submitted','task-id',3),taskEventKey('task_submitted','task-id',3));
 assert.notEqual(taskEventKey('task_submitted','task-id',3),taskEventKey('task_submitted','task-id',5));
});
test('notification preferences apply independently; malformed updates fail closed',()=>{
 const prefs={...defaults,announcements:false,tasks:true};
 assert.equal(preferenceAllows('announcement_published',prefs),false);
 for(const kind of [...assigneeKinds,'task_submitted' as const]){assert.equal(preferenceAllows(kind,prefs),true);assert.equal(preferenceAllows(kind,{...prefs,tasks:false}),false);}
 assert.equal(preferenceAllows('direct_message',{...prefs,tasks:false}),true);
 assert.equal(preferenceAllows('missed_call',{...prefs,tasks:false}),true);
 assert.deepEqual(parsePreferences(prefs),prefs);
 assert.throws(()=>parsePreferences({...prefs,tasks:'true'}));
 const {announcements,...incomplete}=prefs;void announcements;assert.throws(()=>parsePreferences(incomplete));
});
// Mock only the Prisma write boundary. This is not proof of PostgreSQL uniqueness.
test('transactional intent writers use scoped metadata, stable keys and skipDuplicates',async()=>{
 const writes:{data:Record<string,unknown>[];skipDuplicates:boolean}[]=[];
 const tx={notificationJob:{createMany:async(input:typeof writes[number])=>{writes.push(input);return {count:input.data.length};}}} as unknown as Prisma.TransactionClient;
 await enqueueAnnouncementNotifications(tx,'tenant','announcement',['employee','employee','owner']);
 await enqueueAnnouncementNotifications(tx,'tenant','announcement',['employee']);
 const row={...task,id:'task-id',tenantId:'tenant',version:3,title:'confidential',description:'secret'} as unknown as WorkTask;
 await enqueueTaskNotifications(tx,row,'submitted','employee',scope);
 await enqueueTaskNotifications(tx,row,'submitted','employee',scope);
 await enqueueTaskNotifications(tx,row,'edited','owner',scope);
 assert.equal(writes.length,4);
 assert.deepEqual(writes[0].data.map(x=>x.membershipId),['employee','owner']);
 assert.equal(writes[0].data[0].eventKey,writes[1].data[0].eventKey);
 assert.deepEqual(writes[2],writes[3]);
 assert.ok(writes.every(w=>w.skipDuplicates));
 for(const w of writes)for(const d of w.data){assert.equal(d.tenantId,'tenant');assert.ok(!('title' in d)&&!('description' in d)&&!('body' in d)&&!('content' in d));}
});
test('intent write failure propagates to source transaction instead of losing event silently',async()=>{
 const tx={notificationJob:{createMany:async()=>{throw new Error('fixture failure');}}} as unknown as Prisma.TransactionClient;
 await assert.rejects(enqueueAnnouncementNotifications(tx,'t','a',['employee']),/fixture failure/);
 const row={...task,id:'task-id',tenantId:'tenant',version:1} as unknown as WorkTask;
 await assert.rejects(enqueueTaskNotifications(tx,row,'created','owner',scope),/fixture failure/);
});
