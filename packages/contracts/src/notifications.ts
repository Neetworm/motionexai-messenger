export type NotificationKind = 'direct_message'|'channel_message'|'meeting_message'|'meeting_invite'|'missed_call';
export interface NotificationPreferences { directMessages:boolean; channelMessages:boolean; meetingMessages:boolean; meetingInvites:boolean; sound:boolean; browser:boolean }
export interface NotificationView { id:string; tenantId:string; kind:NotificationKind; createdAt:string; readAt:string|null; target:{type:'conversation'; conversationId:string; messageId:string; meetingId?:string}|{type:'meeting'; meetingId:string}; }
export interface NotificationPage { tenantId:string; items:NotificationView[]; unread:number; nextCursor:string|null; preferences:NotificationPreferences }
export const DEFAULT_NOTIFICATION_PREFERENCES:NotificationPreferences={directMessages:true,channelMessages:true,meetingMessages:true,meetingInvites:true,sound:false,browser:false};
