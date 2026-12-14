import type { SearchResult } from '@motionexai/contracts';
export type SearchDestination =
  | {page:'messages';conversationId:string}
  | {page:'files'}
  | {page:'directory';membershipId:string}
  | {page:'channels';channelId:string}
  | {page:'departments'|'teams';id:string};
/** Search IDs are navigation hints only. Destination views and API requests
 * must authorize again; do not inject a snippet into message history. */
export function destinationFor(hit:SearchResult):SearchDestination{
  switch(hit.kind){
    case 'message':return {page:'messages',conversationId:hit.conversationId};
    case 'file':return hit.conversationId?{page:'messages',conversationId:hit.conversationId}:{page:'files'};
    case 'employee':return {page:'directory',membershipId:hit.id};
    case 'channel':return {page:'channels',channelId:hit.id};
    case 'department':return {page:'departments',id:hit.id};
    case 'team':return {page:'teams',id:hit.id};
  }
}
