import type { AttachmentView } from './files';
export type ConversationKind = 'direct' | 'channel' | 'meeting';
export interface ConversationView { readonly id: string; readonly kind: ConversationKind; readonly channelId: string | null; readonly participantMembershipIds: readonly string[]; readonly createdAt: string; readonly lastSequence: string; }
export interface MessageView { readonly id: string; readonly conversationId: string; readonly senderMembershipId: string; readonly clientMessageId: string; readonly sequence: string; readonly content: string; readonly createdAt: string; readonly attachment?: AttachmentView | null; }
export interface SendMessageRequest { readonly clientMessageId: string; readonly content: string; readonly attachmentId?: string; }
export interface DirectConversationRequest { readonly membershipId: string; }
export interface MessagePage { readonly items: readonly MessageView[]; readonly nextBeforeSequence: string | null; }
export interface MessageSyncResponse { readonly items: readonly MessageView[]; readonly highWaterSequence: string; }
export interface ConversationEvent { readonly eventId: string; readonly type: 'message.created'; readonly tenantId: string; readonly conversationId: string; readonly message: MessageView; }
export interface ReceiptRequest { readonly sequence: string; readonly state: 'delivered' | 'read'; }
export interface UnreadCount { readonly conversationId: string; readonly count: number; }
export interface ReceiptView { readonly conversationId: string; readonly lastDeliveredSequence: string; readonly lastReadSequence: string; }
export interface PresenceEvent { readonly tenantId: string; readonly membershipId: string; readonly state: 'online'|'offline'; }
