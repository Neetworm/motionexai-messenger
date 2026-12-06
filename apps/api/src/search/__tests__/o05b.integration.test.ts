/** Runs against migrated, isolated PostgreSQL only. File rows are search fixtures,
 * not evidence of successful uploads; O05A exercises real storage and scanning. */
import {randomUUID} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {PrismaService} from '../../database/prisma.service';
import {RbacService,type ActorContext} from '../../auth/rbac.service';
import {AuditService} from '../../auth/audit.service';
import {ChannelService} from '../../auth/channel.service';
import {MessagingService} from '../../messaging/messaging.service';
import {assertIsolatedTestDatabase} from '../../database/test-database';
import {SearchService} from '../search.service';
const enabled=process.env.O05_RUN_INTEGRATION==='1';const run=randomUUID();
function testUrl(value:string|undefined){if(!value||!/^motionexai_test_[a-z0-9_]+$/.test(decodeURIComponent(new URL(value).pathname.slice(1))))throw new Error('Dedicated isolated test database required');return value;}
describe.skipIf(!enabled)('O05B PostgreSQL full text search',()=>{
 let db:PrismaService,migrator:PrismaClient,search:SearchService,messaging:MessagingService,channels:ChannelService;
 let owner:ActorContext,employee:ActorContext,admin:ActorContext,foreign:ActorContext,manager:ActorContext;
 let ownerId:string,employeeId:string,managerId:string,foreignId:string;let safe=false;const orgs:string[]=[],users:string[]=[];
 const term='needle';
 async function org(label:string){const row=await db.organization.create({data:{name:`O05B ${label}`,slug:`o05b-${run}-${label}`}});orgs.push(row.id);return row.id;}
 async function member(tenantId:string,role:ActorContext['role'],label:string){const u=await db.user.create({data:{keycloakSub:`o05b-${run}-${label}`,displayName:`${term} ${label}`,email:`${run}-${label}@example.invalid`,emailVerified:true}});users.push(u.id);const m=await db.transactionWithTenant(tenantId,tx=>tx.membership.create({data:{tenantId,userId:u.id,role}}));return {actor:{tenantId,userId:u.id,role},id:m.id};}
 async function asset(name:string,status='ready'){return db.transactionWithTenant(owner.tenantId,tx=>tx.fileAsset.create({data:{tenantId:owner.tenantId,uploaderMembershipId:ownerId,name,size:8,mediaType:'text/plain',sha256:'a'.repeat(64),status}}));}
 const query=(actor:ActorContext,category:string,extra:Record<string,unknown>={})=>search.search(actor,{query:term,category,...extra});
 beforeAll(async()=>{
  db=new PrismaService({datasourceUrl:testUrl(process.env.O05_TEST_DATABASE_URL)});migrator=new PrismaClient({datasourceUrl:testUrl(process.env.O05_TEST_MIGRATION_URL)});
  await assertIsolatedTestDatabase(db,migrator);safe=true;
  const rbac=new RbacService();search=new SearchService(db,rbac);messaging=new MessagingService(db,rbac);channels=new ChannelService(db,rbac,new AuditService(db));
  const a=await org('a'),b=await org('b');const o=await member(a,'owner','owner');owner=o.actor;ownerId=o.id;const e=await member(a,'member','employee');employee=e.actor;employeeId=e.id;admin=(await member(a,'admin','admin')).actor;const g=await member(a,'manager','manager');manager=g.actor;managerId=g.id;const f=await member(b,'owner','foreign');foreign=f.actor;foreignId=f.id;
 },60000);
 afterAll(async()=>{try{if(safe&&migrator)for(const tenantId of orgs)await migrator.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('app.tenant_id',${tenantId},true)`;await tx.message.deleteMany({where:{tenantId}});await tx.fileAsset.deleteMany({where:{tenantId}});await tx.messageReceipt.deleteMany({where:{tenantId}});await tx.conversation.deleteMany({where:{tenantId}});await tx.channel.deleteMany({where:{tenantId}});await tx.team.deleteMany({where:{tenantId}});await tx.department.deleteMany({where:{tenantId}});await tx.auditEvent.deleteMany({where:{tenantId}});await tx.membership.deleteMany({where:{tenantId}});await tx.organization.delete({where:{id:tenantId}});});if(safe&&users.length)await migrator.user.deleteMany({where:{id:{in:users}}});}finally{await db?.$disconnect();await migrator?.$disconnect();}},60000);
 it('searches persisted messages, enforces direct participant and foreign tenant boundaries',async()=>{
  const c=await messaging.direct(owner,employeeId);const m=await messaging.send(owner,c.id,randomUUID(),'needle direct');expect((await query(employee,'message')).items.some(x=>x.id===m.id)).toBe(true);expect((await query(admin,'message')).items.some(x=>x.id===m.id)).toBe(false);expect((await query(foreign,'message',{conversationId:c.id})).items).toEqual([]);
  expect((await query(employee,'message',{conversationId:c.id})).items.some(x=>x.id===m.id)).toBe(true);
  expect((await search.search(employee,{query:"' ; DROP TABLE messages; --",category:'message'})).items).toEqual([]);
  await expect(search.search(employee,{query:''})).rejects.toMatchObject({status:400});
 });
 it('private channel messages and attached file metadata require current participation',async()=>{
  const ch=await channels.create(owner,'needle private',null,'private',null,null);await channels.addMember(owner,ch.channelId,employeeId);const c=await messaging.channel(owner,ch.channelId);const f=await asset('needle-private.txt');const m=await messaging.send(owner,c.id,randomUUID(),'needle private',f.id);const own=await asset('needle-unshared.txt');const rejected=await asset('needle-rejected.txt','rejected');
  for(const [category,id] of [['channel',ch.channelId],['file',f.id],['message',m.id]]){expect((await query(employee,category)).items.some(x=>x.id===id)).toBe(true);expect((await query(admin,category)).items.some(x=>x.id===id)).toBe(false);expect((await query(foreign,category)).items.some(x=>x.id===id)).toBe(false);}
  expect((await query(owner,'file')).items.some(x=>x.id===own.id)).toBe(true);expect((await query(employee,'file')).items.some(x=>x.id===own.id)).toBe(false);expect((await query(owner,'file')).items.some(x=>x.id===rejected.id)).toBe(false);
  await channels.removeMember(owner,ch.channelId,employeeId);for(const [category,id] of [['channel',ch.channelId],['file',f.id],['message',m.id]])expect((await query(employee,category)).items.some(x=>x.id===id)).toBe(false);
  expect((await channels.listVisible(employee)).some(row=>row.channelId===ch.channelId)).toBe(false);await expect(messaging.history(employee,c.id)).rejects.toThrow();
 });
 it('R-036 keeps archived-channel metadata hidden while authorized message history remains searchable',async()=>{
  const ch=await channels.create(owner,'needle archive visibility',null,'public',null,null);const c=await messaging.channel(employee, ch.channelId);const saved=await messaging.send(owner,c.id,randomUUID(),'needle historical archive message');
  expect((await channels.listVisible(employee)).some(row=>row.channelId===ch.channelId)).toBe(true);expect((await query(employee,'channel')).items.some(row=>row.id===ch.channelId)).toBe(true);
  await channels.archive(owner,ch.channelId);
  expect((await channels.listVisible(employee)).some(row=>row.channelId===ch.channelId)).toBe(false);expect((await query(employee,'channel')).items.some(row=>row.id===ch.channelId)).toBe(false);
  expect((await messaging.history(employee,c.id)).some(row=>row.id===saved.id)).toBe(true);expect((await query(employee,'message')).items.some(row=>row.id===saved.id)).toBe(true);
 });
 it('searches active organizational scope without department-to-team privilege escalation',async()=>{
  const tenantId=owner.tenantId;const {d,t,c}=await db.transactionWithTenant(tenantId,async tx=>{const d=await tx.department.create({data:{tenantId,name:'needle department'}});const t=await tx.team.create({data:{tenantId,departmentId:d.id,name:'needle team'}});await tx.departmentMember.create({data:{tenantId,departmentId:d.id,membershipId:employeeId}});await tx.teamManager.create({data:{tenantId,teamId:t.id,membershipId:managerId}});const c=await tx.channel.create({data:{tenantId,name:'needle scoped',visibility:'public',departmentId:d.id,teamId:t.id,createdBy:owner.userId}});return {d,t,c};});
  expect((await query(employee,'department')).items.some(x=>x.id===d.id)).toBe(true);expect((await query(employee,'team')).items.some(x=>x.id===t.id)).toBe(false);expect((await query(employee,'channel')).items.some(x=>x.id===c.id)).toBe(false);expect((await query(manager,'team')).items.some(x=>x.id===t.id)).toBe(true);expect((await query(manager,'channel')).items.some(x=>x.id===c.id)).toBe(true);expect((await query(admin,'team')).items.some(x=>x.id===t.id)).toBe(true);expect((await query(admin,'channel')).items.some(x=>x.id===c.id)).toBe(false);
  await db.transactionWithTenant(tenantId,tx=>tx.membership.update({where:{id:managerId,tenantId},data:{role:'member'}}));expect((await query(manager,'team')).items.some(x=>x.id===t.id)).toBe(false);
 });
 it('paginates actual authorized records deterministically without foreign directory entries',async()=>{
  const all=await query(owner,'all',{limit:50});expect(all.items.some(x=>x.kind==='employee'&&x.id===ownerId)).toBe(true);expect(all.items.some(x=>x.id===foreignId)).toBe(false);expect((await query(foreign,'employee')).items.map(x=>x.id)).toEqual([foreignId]);
  const collected:string[]=[];let cursor:string|null=null;let pages=0;do{const page=await query(owner,'all',{limit:2,...(cursor?{cursor}:{})});collected.push(...page.items.map(x=>`${x.kind}:${x.id}`));cursor=page.nextCursor;if(++pages>100)throw new Error('Pagination did not terminate');}while(cursor);expect(collected).toEqual(all.items.map(x=>`${x.kind}:${x.id}`));expect(new Set(collected).size).toBe(collected.length);
 });
 it('revoked membership is denied and six expression indexes exist',async()=>{
  const names=await db.$queryRaw<{indexname:string}[]>`SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname IN ('messages_content_fts_idx','file_assets_metadata_fts_idx','users_directory_fts_idx','departments_metadata_fts_idx','teams_metadata_fts_idx','channels_metadata_fts_idx')`;expect(names.length).toBe(6);
  await db.transactionWithTenant(employee.tenantId,tx=>tx.membership.update({where:{id:employeeId,tenantId:employee.tenantId},data:{status:'suspended'}}));await expect(query(employee,'all')).rejects.toMatchObject({status:403});
 });
});
