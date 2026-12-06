import assert from 'node:assert/strict';
import {it} from 'vitest';
import {SearchApi} from '../search-api';
import {destinationFor} from '../search-navigation';
import type {SearchResult} from '@motionexai/contracts';
import type {SessionRequestRunner} from '../workspace-api';
const run:SessionRequestRunner=async(expected,task,signal)=>{assert.deepEqual(expected,{userId:'user',tenantId:'tenant'});if(signal?.aborted)throw new Error('aborted');return task('test-token',null);};
const message={kind:'message',id:'message',title:'Message',summary:'needle',conversationId:'conversation',sequence:'1'} as const;
it('search sends authenticated POST with literal query and cursor in body',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async(input,init)=>{assert.equal(String(input),'http://localhost/v1/search');assert.equal(init?.method,'POST');assert.equal(init?.cache,'no-store');assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-token');assert.deepEqual(JSON.parse(String(init?.body)),{query:"a' --",category:'message',cursor:'cursor',limit:10});return Response.json({tenantId:'tenant',items:[message],nextCursor:null});};
 try{const api=new SearchApi(run,'user','tenant',()=> 'http://localhost/v1');assert.equal((await api.search({query:"a' --",category:'message',cursor:'cursor',limit:10})).items[0].id,'message');}finally{globalThis.fetch=original;}
});
it('rejects wrong-workspace, wrong-category and cancelled requests',async()=>{
 const original=globalThis.fetch;try{const api=new SearchApi(run,'user','tenant',()=> 'http://localhost/v1');globalThis.fetch=async()=>Response.json({tenantId:'other',items:[message],nextCursor:null});await assert.rejects(api.search({query:'needle'}),/Workspace response mismatch/);globalThis.fetch=async()=>Response.json({tenantId:'tenant',items:[message],nextCursor:null});await assert.rejects(api.search({query:'needle',category:'employee'}),/category mismatch/);const abort=new AbortController();abort.abort();await assert.rejects(api.search({query:'needle'},abort.signal),/aborted/);}finally{globalThis.fetch=original;}
});
it('routes each actual result kind without inventing participant identities',()=>{
 const f={kind:'file',id:'file',title:'file.txt',summary:'text/plain',file:{id:'file',name:'file.txt',size:1,mediaType:'text/plain'},conversationId:null,messageId:null} as const;
 assert.deepEqual(destinationFor(message),{page:'messages',conversationId:'conversation'});assert.deepEqual(destinationFor(f),{page:'files'});assert.deepEqual(destinationFor({...f,conversationId:'conversation'}),{page:'messages',conversationId:'conversation'});
 for(const kind of ['employee','channel','team','department'] as const){const result:SearchResult={kind,id:'id',title:'Name',summary:''};assert.deepEqual(destinationFor(result),kind==='employee'?{page:'directory',membershipId:'id'}:kind==='channel'?{page:'channels',channelId:'id'}:{page:kind==='team'?'teams':'departments',id:'id'});}
});
