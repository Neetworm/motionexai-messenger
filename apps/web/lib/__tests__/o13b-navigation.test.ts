import {test} from 'vitest';
import assert from 'node:assert/strict';
import {createShellHistoryState,restoreShellNavigation,shellPageHref} from '../shell-navigation';
import {AnnouncementsApi} from '../announcements-api';
import {TasksApi} from '../tasks-api';
import type {SessionRequestRunner} from '../workspace-api';
const id='55b418a8-6217-4b7b-9e66-a2f5903a9411',tenant='tenant-a',user='user-a';
const run:SessionRequestRunner=async(expected,task)=>{assert.deepEqual(expected,{userId:user,tenantId:tenant});return task('fixture-token',null);};
test('notification targets restore only in the correct tenant and destination',()=>{
 for(const [page,type] of [['announcements','announcement'],['tasks','task']] as const){
  const target={type,id};const state=createShellHistoryState(tenant,page,['notifications'],target);
  assert.deepEqual(restoreShellNavigation(state,null,tenant).selectedResource,target);
  assert.equal(restoreShellNavigation(state,null,'tenant-b').selectedResource,null);
  assert.equal(restoreShellNavigation({...state,page:'messages'},null,tenant).selectedResource,null);
  assert.equal(restoreShellNavigation({...state,selectedResource:{type,id:'invalid'}},null,tenant).selectedResource,null);
  assert.ok(!shellPageHref('https://example.test/',page).includes(id));
 }
});
test('exact target GET uses existing authenticated endpoints and rejects wrong tenant or resource',async()=>{
 const old=globalThis.fetch,env=process.env.NEXT_PUBLIC_API_BASE_URL;process.env.NEXT_PUBLIC_API_BASE_URL='http://localhost:3001';
 try{
  const requests:string[]=[];let response={id,tenantId:tenant};
  globalThis.fetch=async(url,init)=>{assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer fixture-token');assert.equal(init?.cache,'no-store');assert.equal(init?.method,'GET');requests.push(new URL(String(url)).pathname);return new Response(JSON.stringify(response),{status:200});};
  const announcements=new AnnouncementsApi(run,user,tenant),tasks=new TasksApi(run,user,tenant);
  assert.equal((await announcements.get(id)).id,id);assert.equal((await tasks.get(id)).id,id);
  assert.deepEqual(requests,[`/v1/announcements/${id}`,`/v1/tasks/${id}`]);
  response={id,tenantId:'tenant-b'};await assert.rejects(announcements.get(id),/Workspace response mismatch/);await assert.rejects(tasks.get(id),/Workspace response mismatch/);
  response={id:'other',tenantId:tenant};await assert.rejects(announcements.get(id),/Resource response mismatch/);await assert.rejects(tasks.get(id),/Resource response mismatch/);
 }finally{globalThis.fetch=old;if(env===undefined)delete process.env.NEXT_PUBLIC_API_BASE_URL;else process.env.NEXT_PUBLIC_API_BASE_URL=env;}
});
