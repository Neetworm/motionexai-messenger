import assert from 'node:assert/strict';
import {it} from 'vitest';
import {parseSearch,cursorFor,mergeSearchRows} from '../search-query';
const id='12345678-1234-4234-8234-123456789abc';
it('validates query, categories, size and controls',()=>{
 for(const value of [null,{}, {query:''},{query:'  '},{query:'x'.repeat(201)},{query:'x\u0000'},{query:'x',category:'secret'},{query:'x',limit:0},{query:'x',limit:51},{query:'x',limit:1.1},{query:'x',limit:'10'}])assert.throws(()=>parseSearch(value));
 const q=parseSearch({query:"  x' OR 1=1 --  ",category:'message'});assert.equal(q.query,"x' OR 1=1 --");assert.deepEqual(q.kinds,['message']);
});
it('conversation filter only accepts UUID and supported categories',()=>{
 assert.throws(()=>parseSearch({query:'a',conversationId:'foreign'}));assert.throws(()=>parseSearch({query:'a',conversationId:id,category:'employee'}));
 assert.deepEqual(parseSearch({query:'a',conversationId:id}).kinds,['message','file']);
});
it('cursor round trip binds query, category and filter',()=>{
 const q=parseSearch({query:'needle',category:'all'});const cursor=cursorFor(q,{kind:'message',id});assert.deepEqual(parseSearch({query:'needle',cursor,limit:10}).after,{kind:'message',id});
 for(const input of [{query:'other',cursor},{query:'needle',category:'file',cursor},{query:'needle',conversationId:id,cursor},{query:'needle',cursor:'%%%'}])assert.throws(()=>parseSearch(input));
});
it('merges chunk results without duplicate IDs in stable order',()=>{
 assert.deepEqual(mergeSearchRows([{id:'c'},{id:'a'},{id:'b'},{id:'a'}],2),[{id:'a'},{id:'b'}]);
});
