import type { AttachmentView } from './files';
export const SEARCH_KINDS = ['message','file','employee','department','team','channel'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export type SearchCategory = SearchKind | 'all';
export interface SearchRequest {
  readonly query: string;
  readonly category?: SearchCategory;
  readonly cursor?: string;
  readonly limit?: number;
  /** Optional filter for messages/files. Never establishes authorization. */
  readonly conversationId?: string;
}
interface BaseSearchHit { readonly id:string; readonly title:string; readonly summary:string; }
export type SearchResult =
  | (BaseSearchHit & {readonly kind:'message';readonly conversationId:string;readonly sequence:string})
  | (BaseSearchHit & {readonly kind:'file';readonly file:AttachmentView;readonly conversationId:string|null;readonly messageId:string|null})
  | (BaseSearchHit & {readonly kind:'employee'|'department'|'team'|'channel'});
export interface SearchPage {readonly tenantId:string;readonly items:readonly SearchResult[];readonly nextCursor:string|null;}
