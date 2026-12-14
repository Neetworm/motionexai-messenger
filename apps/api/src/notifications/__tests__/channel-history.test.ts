import {test} from 'vitest';
import assert from 'node:assert/strict';
import type {Conversation,Prisma} from '@prisma/client';
import {conversationEligible,enqueueMessageNotification} from '../notification-intents';
import type {CurrentActorContext} from '../../auth/rbac.service';
const actor:CurrentActorContext={tenantId:'tenant',userId:'user',membershipId:'member',role:'member'};
const conversation={tenantId:'tenant',id:'conversation',kind:'channel',channelId:'channel'} as Conversation;
/** Simulated Prisma query outcomes; actual shared channel policy and producer are exercised. */
function fixture(visible:boolean,active:boolean,joined:boolean){let writes=0;const tx={channel:{findFirst:async({select}:{select?:unknown})=>select?(active?{id:'channel'}:null):visible?{id:'channel',isDefault:false,status:active?'active':'archived'}:null,findFirstOrThrow:async()=>({isDefault:false})},channelMember:{findFirst:async()=>joined?{id:'assignment'}:null,findMany:async()=>[{membershipId:'member'}]},membership:{findMany:async()=>[{id:'member',userId:'user',role:'member'}]},notificationJob:{createMany:async()=>{writes++;}}} as unknown as Prisma.TransactionClient;return {tx,writes:()=>writes};}
test('R-069 read eligibility survives archive while post and new channel notification production remain denied',async()=>{
 const f=fixture(true,false,true);assert.equal(await conversationEligible(f.tx,actor,conversation),true);assert.equal(await conversationEligible(f.tx,actor,conversation,'post'),false);await enqueueMessageNotification(f.tx,conversation,'message','sender');assert.equal(f.writes(),0);
});
test('R-069 does not bypass revoked private access or foreign tenant checks',async()=>{
 const f=fixture(false,false,false);assert.equal(await conversationEligible(f.tx,actor,conversation),false);const other=fixture(true,true,true);assert.equal(await conversationEligible(other.tx,{...actor,tenantId:'foreign'},conversation),false);
});
test('new active channel notification still requires participation; historical read uses existing read policy',async()=>{
 const f=fixture(true,true,false);assert.equal(await conversationEligible(f.tx,actor,conversation),true);assert.equal(await conversationEligible(f.tx,actor,conversation,'post'),false);await enqueueMessageNotification(f.tx,conversation,'message','sender');assert.equal(f.writes(),0);
 const joined=fixture(true,true,true);await enqueueMessageNotification(joined.tx,conversation,'message','sender');assert.equal(joined.writes(),1);
});
