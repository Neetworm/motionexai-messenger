import { createHash } from 'node:crypto';
import { SEARCH_KINDS, type SearchKind, type SearchCategory } from '@motionexai/contracts';
import { UUID } from '../files/file-validation';
export interface SearchCursor { kind:SearchKind; id:string; }
export interface ValidatedSearch {
  query:string;category:SearchCategory;limit:number;conversationId?:string;fingerprint:string;kinds:readonly SearchKind[];after?:SearchCursor;
}
/** Cursor carries only a filter digest and deterministic keyset. It never grants access. */
export function parseSearch(input:unknown):ValidatedSearch{
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Search request required');
  const body=input as Record<string,unknown>;
  if(typeof body.query!=='string'||body.query.length>200||!body.query.trim()||/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(body.query))throw new Error('Search query must contain 1 to 200 valid characters');
  const query=body.query.trim().normalize('NFC');
  if(query.length>200)throw new Error('Search query too long');
  const category=body.category??'all';
  if(typeof category!=='string'||(category!=='all'&&!(SEARCH_KINDS as readonly string[]).includes(category)))throw new Error('Invalid search category');
  const limit=body.limit??30;
  if(typeof limit!=='number'||!Number.isInteger(limit)||limit<1||limit>50)throw new Error('Search limit must be 1 to 50');
  const conversationId=body.conversationId;
  if(conversationId!==undefined&&(typeof conversationId!=='string'||!UUID.test(conversationId)||!['all','message','file'].includes(category)))throw new Error('Invalid conversation filter');
  const conv=typeof conversationId==='string'?conversationId.toLowerCase():undefined;
  const kinds:readonly SearchKind[]=category==='all'?(conv?(['message','file'] as const):SEARCH_KINDS):[category as SearchKind];
  const fingerprint=createHash('sha256').update(JSON.stringify([query,category,conv??null])).digest('hex');
  let after:SearchCursor|undefined;
  if(body.cursor!==undefined){
    if(typeof body.cursor!=='string'||body.cursor.length>512||!/^[A-Za-z0-9_-]+$/.test(body.cursor))throw new Error('Invalid search cursor');
    try{const decoded=JSON.parse(Buffer.from(body.cursor,'base64url').toString('utf8')) as Record<string,unknown>;
      if(decoded.fingerprint!==fingerprint||typeof decoded.kind!=='string'||!kinds.includes(decoded.kind as SearchKind)||typeof decoded.id!=='string'||!UUID.test(decoded.id))throw new Error('Invalid search cursor');
      after={kind:decoded.kind as SearchKind,id:decoded.id.toLowerCase()};
    }catch{throw new Error('Invalid search cursor');}
  }
  return {query,category:category as SearchCategory,limit,conversationId:conv,kinds,fingerprint,after};
}
export function cursorFor(search:ValidatedSearch,last:SearchCursor):string{
  return Buffer.from(JSON.stringify({fingerprint:search.fingerprint,kind:last.kind,id:last.id}),'utf8').toString('base64url');
}
/** Every chunk contributes at most the requested page size. IDs are canonical
 * UUID strings; lexicographic order matches PostgreSQL UUID byte order. */
export function mergeSearchRows<T extends {id:string}>(rows:readonly T[],take:number):T[]{
  return [...new Map(rows.map(row=>[row.id,row])).values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).slice(0,take);
}
