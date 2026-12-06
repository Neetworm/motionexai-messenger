export type FileStatus = 'quarantined' | 'ready' | 'rejected' | 'failed' | 'deleting' | 'deleted';
export interface AttachmentView {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mediaType: string;
}
export interface FileView extends AttachmentView {
  readonly tenantId: string;
  readonly status: FileStatus;
  readonly uploaderMembershipId: string;
  readonly createdAt: string;
  readonly conversationId: string | null;
  readonly messageId: string | null;
  readonly canDelete: boolean;
}
export interface FilePage { readonly items: readonly FileView[]; readonly nextCursor: string | null; }
export interface FileLimits { readonly maxBytes: number; readonly mediaTypes: readonly string[]; }

export interface FileQuery { readonly cursor?: string; readonly limit?: number; readonly query?: string; readonly scope?: 'all' | 'shared' | 'private'; }
