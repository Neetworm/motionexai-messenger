/** Transactional producers for the existing durable notification jobs. */
import type { Prisma, WorkTask } from '@prisma/client';
import type { TaskHistoryAction, TaskStatus } from '@motionexai/contracts';
import type { ScopeSnapshot,TaskAccess } from '../tasks/policy';
import { uniqueRecipients } from './policy';
import {taskNotificationKind,taskRecipients,taskEventKey} from './enterprise-policy';
export function taskAccess(row:Pick<WorkTask,'assigneeMembershipId'|'departmentId'|'teamId'|'status'|'requiresApproval'>):TaskAccess{return {assigneeMembershipId:row.assigneeMembershipId,departmentId:row.departmentId,teamId:row.teamId,status:row.status as TaskStatus,requiresApproval:row.requiresApproval};}
/** Called only after publication-time recipients are persisted, under tenant lock. */
export async function enqueueAnnouncementNotifications(tx:Prisma.TransactionClient,tenantId:string,announcementId:string,recipients:string[]){
 const data=uniqueRecipients(recipients).map(membershipId=>({tenantId,membershipId,announcementId,kind:'announcement_published',eventKey:`announcement_published:${announcementId}`}));
 if(data.length)await tx.notificationJob.createMany({data,skipDuplicates:true});
}
/** Called from the existing versioned history transaction. No notification for ordinary edits or self-actions. */
export async function enqueueTaskNotifications(tx:Prisma.TransactionClient,row:WorkTask,action:TaskHistoryAction,actorId:string,scope:ScopeSnapshot){
 const kind=taskNotificationKind(action);if(!kind)return;
 const data=taskRecipients(scope,taskAccess(row),kind,actorId).map(membershipId=>({tenantId:row.tenantId,membershipId,taskId:row.id,kind,eventKey:taskEventKey(kind,row.id,row.version)}));
 if(data.length)await tx.notificationJob.createMany({data,skipDuplicates:true});
}
