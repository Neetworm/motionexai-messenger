import assert from 'node:assert/strict';
import { it } from 'vitest';
import { FilesApi } from '../files-api';
import { mergeMessages, newPending, reconcilePending } from '../messaging/model';
import type { MessageView, FileView } from '@motionexai/contracts';
import type { SessionRequestRunner } from '../workspace-api';
const tenant='tenant-a',user='user-a';
const file:FileView={id:'asset',tenantId:tenant,name:'sample.txt',size:4,mediaType:'text/plain',status:'ready',uploaderMembershipId:'member-a',createdAt:'2026-12-06T00:00:00.000Z',conversationId:null,messageId:null,canDelete:true};
const run:SessionRequestRunner=async(expected,task,signal)=>{assert.deepEqual(expected,{userId:user,tenantId:tenant});if(signal?.aborted)throw new Error('aborted');return task('test-token',null);};
it('file API sends actual multipart bytes, authenticated JSON queries and protected binary downloads',async()=>{
  const original=globalThis.fetch;const paths:string[]=[];
  globalThis.fetch=async(input,init)=>{const url=String(input);paths.push(url);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-token');assert.equal(init?.cache,'no-store');
    if(url.endsWith('/files/query')){assert.deepEqual(JSON.parse(String(init?.body)),{scope:'private',query:'sample',limit:30});return Response.json({items:[file],nextCursor:null});}
    if(url.endsWith('/files/asset/download'))return new Response('data');
    if(url.endsWith('/files')&&init?.method==='POST'){assert.ok(init.body instanceof FormData);assert.equal(await (init.body.get('file') as File).text(),'data');assert.equal(new Headers(init.headers).has('content-type'),false);return Response.json(file);}
    if(url.endsWith('/files/asset')&&init?.method==='DELETE')return Response.json({id:'asset',status:'deleted'});
    return Response.json({maxBytes:1024,mediaTypes:['text/plain']});};
  try{const api=new FilesApi(run,user,tenant,()=> 'http://localhost:3001/v1');assert.equal((await api.limits()).maxBytes,1024);assert.equal((await api.list(undefined,undefined,{scope:'private',query:'sample'})).items[0].id,'asset');assert.equal((await api.upload(new File(['data'],'sample.txt',{type:'text/plain'}))).status,'ready');assert.equal(await (await api.download('asset')).text(),'data');assert.equal((await api.remove('asset')).status,'deleted');assert.equal(paths.length,5);}finally{globalThis.fetch=original;}
});
it('rejects cross-workspace file response before publishing it',async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>Response.json({items:[{...file,tenantId:'other-tenant'}],nextCursor:null});
  try{await assert.rejects(new FilesApi(run,user,tenant,()=> 'http://localhost').list(),/Workspace response mismatch/);}finally{globalThis.fetch=original;}
});
it('attachment IDs survive pending retries and must match the persisted message identity',()=>{
  const p=newPending('conversation','Shared a file',()=> 'uuid','asset');const m:MessageView={id:'message',conversationId:'conversation',sequence:'1',senderMembershipId:'member-a',clientMessageId:'uuid',content:p.content,createdAt:file.createdAt,attachment:file};
  assert.equal(p.attachmentId,'asset');assert.equal(reconcilePending([p],[{...m,attachment:null}],'member-a').length,1);assert.equal(reconcilePending([p],[m],'member-a').length,0);assert.throws(()=>mergeMessages(m.conversationId,[m],[{...m,attachment:{...file,id:'other'}}]),/Conflicting/);
});
