export type AnnouncementPriority = 'normal'|'important'|'urgent'|'critical'|'emergency';
export type AnnouncementStatus = 'draft'|'scheduled'|'published'|'archived'|'expired'|'cancelled';
export type AnnouncementAudience = 'organization'|'department'|'team'|'employee';
export interface AnnouncementInput {
  title:string; body:string; priority:AnnouncementPriority; audience:AnnouncementAudience;
  targetIds:string[]; mandatory:boolean; scheduledAt:string|null; expiresAt:string|null; acknowledgementDueAt:string|null;
}
export interface AnnouncementView extends AnnouncementInput {
  id:string; tenantId:string; authorMembershipId:string; status:AnnouncementStatus;
  publishedAt:string|null; createdAt:string; updatedAt:string; version:number;
  acknowledgedAt:string|null; canAcknowledge:boolean; canManage:boolean; acknowledgementOverdue:boolean;
}
export interface AnnouncementPage {tenantId:string;items:AnnouncementView[];nextCursor:string|null}
export interface AnnouncementOptions {tenantId:string;canManage:boolean;organization:boolean;departmentIds:string[];teamIds:string[];membershipIds:string[]}
export interface AnnouncementReport {tenantId:string;announcementId:string;recipientCount:number;acknowledgedCount:number;pendingCount:number;recipients:{membershipId:string;acknowledgedAt:string|null;currentlyEligible:boolean}[]}
export type AnnouncementAction = 'publish'|'schedule'|'archive'|'cancel'|'acknowledge';
export interface AnnouncementCommand {action:AnnouncementAction;version?:number}
