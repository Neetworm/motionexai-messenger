export type TaskPriority='low'|'normal'|'high'|'urgent';
export type TaskStatus='open'|'in_progress'|'submitted'|'completed'|'cancelled';
export type TaskAction='start'|'submit'|'complete'|'approve'|'reject'|'cancel';
export interface TaskInput {title:string;description:string;assigneeMembershipId:string;departmentId:string|null;teamId:string|null;priority:TaskPriority;dueAt:string|null;requiresApproval:boolean}
export interface TaskView extends TaskInput {id:string;tenantId:string;creatorMembershipId:string;status:TaskStatus;version:number;createdAt:string;updatedAt:string;overdue:boolean;canEdit:boolean;canManage:boolean;allowedActions:TaskAction[]}
export interface TaskPage {tenantId:string;items:TaskView[];nextCursor:string|null}
export interface TaskFilter {view?:'all'|'mine'|'managed';status?:TaskStatus;priority?:TaskPriority;assigneeMembershipId?:string;departmentId?:string;overdue?:boolean;sort?:'newest'|'oldest';cursor?:string;limit?:number}
export interface TaskOptions {tenantId:string;canManage:boolean;organization:boolean;departmentIds:string[];teamIds:string[];membershipIds:string[];scopes:{kind:'department'|'team';id:string;departmentId:string|null;membershipIds:string[]}[]}
export type TaskHistoryAction='created'|'edited'|'reassigned'|'started'|'submitted'|'completed'|'approved'|'rejected'|'cancelled';
export interface TaskHistoryEntry {id:string;actorMembershipId:string|null;version:number;action:TaskHistoryAction;details:Record<string,string|boolean|null>;createdAt:string}
export interface TaskHistoryPage {tenantId:string;taskId:string;items:TaskHistoryEntry[];nextVersion:number|null}
export interface TaskCommand {action:TaskAction;version:number}
