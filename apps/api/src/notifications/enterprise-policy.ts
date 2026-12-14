import type { AnnouncementAudience, TaskHistoryAction, TaskNotificationKind } from '@motionexai/contracts';
import { eligibleRecipients, type ScopeSnapshot } from '../announcements/policy';
import { canManageTask, canReadTask, type TaskAccess } from '../tasks/policy';
import { uniqueRecipients } from './policy';
export const assigneeKinds:TaskNotificationKind[]=['task_assigned','task_reassigned','task_approved','task_rejected','task_cancelled'];
export function announcementVisible(scope:ScopeSnapshot,memberId:string,audience:AnnouncementAudience,ids:string[],snapshotMember:boolean,published:boolean):boolean {
 return published&&snapshotMember&&eligibleRecipients(scope,audience,ids).includes(memberId);
}
export function taskNotificationVisible(scope:ScopeSnapshot,actor:{membershipId:string;role:string},task:TaskAccess,kind:string):boolean {
 if(!scope.members.some(m=>m.id===actor.membershipId&&m.role===actor.role))return false;
 if(kind==='task_submitted')return actor.membershipId!==task.assigneeMembershipId&&canManageTask(scope,actor,task);
 return assigneeKinds.some(k=>k===kind)&&actor.membershipId===task.assigneeMembershipId&&canReadTask(scope,actor,task);
}
export function taskNotificationKind(action:TaskHistoryAction):TaskNotificationKind|null {
 switch(action){case 'created':return 'task_assigned';case 'reassigned':return 'task_reassigned';case 'submitted':return 'task_submitted';case 'approved':return 'task_approved';case 'rejected':return 'task_rejected';case 'cancelled':return 'task_cancelled';default:return null;}
}
export function taskRecipients(scope:ScopeSnapshot,task:TaskAccess,kind:TaskNotificationKind,actorId:string):string[]{
 return uniqueRecipients(scope.members.filter(m=>taskNotificationVisible(scope,{membershipId:m.id,role:m.role},task,kind)).map(m=>m.id),actorId);
}
export function taskEventKey(kind:TaskNotificationKind,id:string,version:number){return `${kind}:${id}:${version}`;}
