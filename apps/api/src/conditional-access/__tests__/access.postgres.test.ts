import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {AddressInfo} from 'node:net';
import {PrismaClient} from '@prisma/client';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {io,type Socket} from 'socket.io-client';
import type {ExecutionContext} from '@nestjs/common';
import {AuditAction,type Role} from '@motionexai/contracts';
import {PrismaService} from '../../database/prisma.service';
import {canRunDatabaseTests,assertIsolatedTestDatabase} from '../../database/test-database';
import {SessionService,type IssuedSession} from '../../auth/session.service';
import {AuthService} from '../../auth/auth.service';
import {IdentityService} from '../../auth/identity.service';
import {MembershipService} from '../../auth/membership.service';
import {TenantGuard,type AuthedRequest} from '../../auth/tenant-guard';
import {RbacService} from '../../auth/rbac.service';
import {AuditService} from '../../auth/audit.service';
import type {ConfigService} from '../../config/config.service';
import {MessagingService} from '../../messaging/messaging.service';
import {RealtimeGateway} from '../../messaging/realtime.gateway';
import {AccessService} from '../access.service';
import {AccessPolicyDeniedError} from '../access-error';
import type {AccessContext} from '../access-enforcement';
import {validateTrustedProxyConfiguration} from '../request-network';
const network=(ip:string|null)=>({ip,userAgent:'O05D integration fixture'});
const local=network('127.0.0.1'),outside=network('192.0.2.91');
type Person={ctx:AccessContext;issued:IssuedSession;membershipId:string};
function waitFor(socket:Socket,event:'connect'|'connect_error'|'disconnect',ms=12000){return new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>{socket.off(event,handler);reject(new Error(`Socket did not emit ${event}`));},ms);const handler=()=>{clearTimeout(timeout);resolve();};socket.once(event,handler);});}
// No fallback URL, protected names fail the central prefix/identity policy.
describe.skipIf(process.env.O05D_RUN_DB!=='1'||!canRunDatabaseTests(true))('O-05D actual PostgreSQL and Socket.IO',()=>{
 let db:PrismaService,migrator:PrismaClient,sessionService:SessionService,auth:AuthService,guard:TenantGuard,access:AccessService;
 let owner:Person,admin:Person,member:Person,foreign:Person,tenant:string,other:string;
 const tenants:string[]=[],users:string[]=[],sessions:string[]=[];let safe=false;
 async function makeOrg(){const id=randomUUID();const row=await db.organization.create({data:{name:'O05D fixture',slug:'o05d-'+id}});tenants.push(row.id);return row.id;}
 async function issue(userId:string,sub:string,tenantId?:string){const issued=await sessionService.issueSession({userId,keycloakSub:sub,tenantId});sessions.push(issued.session.id);return issued;}
 async function makePerson(tenantId:string,role:Role):Promise<Person>{const sub='o05d-'+randomUUID();const u=await db.user.create({data:{keycloakSub:sub,displayName:`O05D ${role}`}});users.push(u.id);const m=await db.transactionWithTenant(tenantId,tx=>tx.membership.create({data:{tenantId,userId:u.id,role}}));const issued=await issue(u.id,sub,tenantId);return {ctx:{tenantId,userId:u.id,role,sessionId:issued.session.id,expectedTenantId:tenantId},issued,membershipId:m.id};}
 async function updatePolicy(callerNetwork:typeof local,enabled:boolean,cidrs:string[]){const current=await access.policy(owner.ctx,callerNetwork);return access.update(owner.ctx,callerNetwork,{enabled,cidrs,expectedVersion:current.policy.version,confirm:true});}
 function guarded(token:string,ip:string,xff?:string){const req={headers:{authorization:`Bearer ${token}`,...(xff?{'x-forwarded-for':xff}:{})},socket:{remoteAddress:ip}} as unknown as AuthedRequest;const ctx={switchToHttp:()=>({getRequest:()=>req})} as unknown as ExecutionContext;return guard.canActivate(ctx);}
 beforeAll(async()=>{
  // The real socket tests require direct loopback transport, not a fake proxy.
  if(process.env.ACCESS_TRUSTED_PROXY_CIDRS?.trim())throw Error('Unset ACCESS_TRUSTED_PROXY_CIDRS for isolated direct-loopback tests');
  db=new PrismaService({datasourceUrl:process.env.DATABASE_URL!});migrator=new PrismaClient({datasourceUrl:process.env.DATABASE_MIGRATION_URL!});
  await Promise.all([db.$connect(),migrator.$connect()]);await assertIsolatedTestDatabase(db,migrator);safe=true;
  validateTrustedProxyConfiguration();sessionService=new SessionService(db,{session:{secret:randomUUID()+randomUUID(),ttlSeconds:3600}} as unknown as ConfigService);
  const memberships=new MembershipService(db);auth=new AuthService({validate:async()=>{throw Error('OIDC not exercised by fixture');}},new IdentityService(db),sessionService,memberships,db);
  guard=new TenantGuard(sessionService,memberships,db);access=new AccessService(db,new AuditService(db));tenant=await makeOrg();other=await makeOrg();
  owner=await makePerson(tenant,'owner');admin=await makePerson(tenant,'admin');member=await makePerson(tenant,'member');foreign=await makePerson(other,'owner');
 },60000);
 afterAll(async()=>{try{if(safe){await assertIsolatedTestDatabase(db,migrator);for(const tenantId of tenants)await migrator.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('app.tenant_id',${tenantId},true)`;await tx.accessSessionObservation.deleteMany({where:{tenantId}});await tx.accessPolicy.deleteMany({where:{tenantId}});await tx.auditEvent.deleteMany({where:{tenantId}});await tx.membership.deleteMany({where:{tenantId}});await tx.organization.delete({where:{id:tenantId}});});if(sessions.length)await migrator.session.deleteMany({where:{id:{in:sessions}}});if(users.length)await migrator.user.deleteMany({where:{id:{in:users}}});}}finally{await db?.$disconnect();await migrator?.$disconnect();}},60000);
 it('defaults unrestricted; lists only authorized currently bound sessions and hides other tenant rows',async()=>{
  expect((await access.policy(owner.ctx,local)).policy.enabled).toBe(false);
  expect(await guarded(member.issued.token,'127.0.0.1')).toBe(true);
  const o=await access.list(owner.ctx,local),a=await access.list(admin.ctx,local),m=await access.list(member.ctx,local);
  expect(o.items.map(s=>s.sessionId)).toContain(member.ctx.sessionId);expect(o.items.map(s=>s.sessionId)).not.toContain(foreign.ctx.sessionId);
  expect(a.items.map(s=>s.sessionId)).not.toContain(owner.ctx.sessionId);expect(m.items.map(s=>s.sessionId)).toEqual([member.ctx.sessionId]);expect((await access.policy(member.ctx,local)).policy.cidrs).toBeNull();
  await expect(access.revoke(owner.ctx,local,foreign.ctx.sessionId)).rejects.toThrow();await expect(access.revoke(admin.ctx,local,owner.ctx.sessionId)).rejects.toThrow();await expect(access.revoke(owner.ctx,local,owner.ctx.sessionId)).rejects.toThrow();
 });
 it('rejects non-owner edits and owner lockout; serializes concurrent policy updates',async()=>{
  const version=(await access.policy(owner.ctx,local)).policy.version;const input={enabled:true,cidrs:['127.0.0.1'],expectedVersion:version,confirm:true};
  await expect(access.update(admin.ctx,local,input)).rejects.toThrow();await expect(access.update(owner.ctx,local,{...input,cidrs:['192.0.2.91']})).rejects.toThrow();
  const result=await Promise.allSettled([access.update(owner.ctx,local,input),access.update(owner.ctx,local,input)]);expect(result.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(result.filter(r=>r.status==='rejected')).toHaveLength(1);
  expect((await access.policy(owner.ctx,local)).policy.version).toBe(version+1);
 });
 it('enforces policy during real tenant binding, denies spoofed forwarding and audits repeated denial once',async()=>{
  const issued=await issue(member.ctx.userId,member.issued.session.keycloakSub);
  await expect(auth.switchTenant(issued.token,tenant,outside)).rejects.toBeInstanceOf(AccessPolicyDeniedError);
  expect((await sessionService.validate(issued.token)).session.currentTenantId).toBeNull();
  await expect(guarded(member.issued.token,'192.0.2.91','127.0.0.1')).rejects.toBeInstanceOf(AccessPolicyDeniedError);
  await expect(guarded(member.issued.token,'192.0.2.91','127.0.0.1')).rejects.toBeInstanceOf(AccessPolicyDeniedError);
  const audits=await db.transactionWithTenant(tenant,tx=>tx.auditEvent.findMany({where:{tenantId:tenant,action:AuditAction.AccessPolicyDenied,targetId:member.ctx.sessionId}}));expect(audits).toHaveLength(1);
  const entered=await auth.switchTenant(issued.token,tenant,local);expect(await guarded(entered.token,'::ffff:127.0.0.1')).toBe(true);await expect(auth.switchTenant(entered.token,other,local)).rejects.toThrow();await sessionService.revoke(entered.token);
 });
 it('denies suspended memberships, then reactivation restores only permitted access',async()=>{
  await db.transactionWithTenant(tenant,tx=>tx.membership.update({where:{id:member.membershipId,tenantId:tenant},data:{status:'suspended'}}));
  try{await expect(guarded(member.issued.token,'127.0.0.1')).rejects.toThrow();await expect(access.list(member.ctx,local)).rejects.toThrow();}finally{await db.transactionWithTenant(tenant,tx=>tx.membership.update({where:{id:member.membershipId,tenantId:tenant},data:{status:'active'}}));}
  expect(await guarded(member.issued.token,'127.0.0.1')).toBe(true);await expect(guarded(member.issued.token,'192.0.2.91')).rejects.toBeInstanceOf(AccessPolicyDeniedError);
 });
 it('remote revocation invalidates the actual signed bearer token and is idempotent',async()=>{
  const fresh=await issue(member.ctx.userId,member.issued.session.keycloakSub,tenant);
  expect(await guarded(fresh.token,'127.0.0.1')).toBe(true);
  await access.revoke(admin.ctx,local,fresh.session.id);await access.revoke(admin.ctx,local,fresh.session.id);
  await expect(sessionService.validate(fresh.token)).rejects.toThrow();await expect(guarded(fresh.token,'127.0.0.1')).rejects.toThrow();
  expect((await access.list(owner.ctx,local)).items.map(s=>s.sessionId)).not.toContain(fresh.session.id);
  const audit=await db.transactionWithTenant(tenant,tx=>tx.auditEvent.findMany({where:{tenantId:tenant,action:AuditAction.AccessSessionRevoked,targetId:fresh.session.id}}));expect(audit).toHaveLength(1);
 });
 it('enforces RLS and tenant-aware observation identity foreign keys',async()=>{
  const flags=await db.$queryRaw<{name:string;rls:boolean;forced:boolean;deletable:boolean}[]>`SELECT c.relname::text AS name,c.relrowsecurity AS rls,c.relforcerowsecurity AS forced,has_table_privilege(current_user,c.oid,'DELETE') AS deletable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('access_policies','access_session_observations')`;expect(flags).toHaveLength(2);expect(flags.every(f=>f.rls&&f.forced&&!f.deletable)).toBe(true);
  expect(await db.accessPolicy.findMany()).toEqual([]);expect(await db.accessSessionObservation.findMany()).toEqual([]);
  expect(await db.transactionWithTenant(other,tx=>tx.accessPolicy.findUnique({where:{tenantId:tenant}}))).toBeNull();
  await expect(db.transactionWithTenant(tenant,tx=>tx.accessSessionObservation.create({data:{tenantId:tenant,sessionId:foreign.ctx.sessionId,userId:member.ctx.userId}}))).rejects.toThrow();
 });
 it('disconnects an idle real Socket.IO client when the allowlist changes and denies reconnection',async()=>{
  const http=createServer(),gateway=new RealtimeGateway(http,sessionService,new MembershipService(db),db,new MessagingService(db,new RbacService()));let socket:Socket|undefined,denied:Socket|undefined;let changed=false;
  try{await new Promise<void>(r=>http.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${(http.address() as AddressInfo).port}`;
   socket=io(url,{auth:{token:member.issued.token},transports:['websocket'],autoConnect:false,reconnection:false});const connected=waitFor(socket,'connect');socket.connect();await connected;
   const disconnected=waitFor(socket,'disconnect');
   // Keep the owner's current allowed loopback address during publish, but
   // change the policy to a different address using an audited fixture policy
   // update from a currently allowed owner address. First broaden, then narrow.
   await updatePolicy(local,true,['127.0.0.1','192.0.2.91']);await updatePolicy(outside,true,['192.0.2.91']);changed=true;await disconnected;
   denied=io(url,{auth:{token:member.issued.token},transports:['websocket'],autoConnect:false,reconnection:false,extraHeaders:{'X-Forwarded-For':'192.0.2.91'}});const rejected=waitFor(denied,'connect_error');denied.connect();await rejected;
  }finally{socket?.disconnect();denied?.disconnect();await gateway.close();if(changed)await updatePolicy(outside,true,['127.0.0.1','192.0.2.91']);}
 },25000);
 it('audited operator recovery disables only the locked-out fixture tenant; other tenant remains untouched',async()=>{
  await updatePolicy(local,true,['192.0.2.91','127.0.0.1']);await updatePolicy(outside,true,['192.0.2.91']);
  await expect(access.policy(owner.ctx,local)).rejects.toBeInstanceOf(AccessPolicyDeniedError);
  await assertIsolatedTestDatabase(db,migrator);await migrator.$transaction(async tx=>{
   await tx.$queryRaw`SELECT set_config('app.tenant_id',${tenant},true)`;await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${tenant}::text,0))`;
   const p=await tx.accessPolicy.findUniqueOrThrow({where:{tenantId:tenant}});const result=await tx.accessPolicy.updateMany({where:{tenantId:tenant,version:p.version},data:{enabled:false,version:{increment:1},updatedAt:new Date()}});expect(result.count).toBe(1);
   await tx.auditEvent.create({data:{tenantId:tenant,actorUserId:owner.ctx.userId,action:AuditAction.AccessPolicyRecovered,targetId:tenant,metadata:JSON.stringify({reason:'isolated acceptance fixture',version:String(p.version+1)})}});
  });
  expect((await access.policy(owner.ctx,local)).policy.enabled).toBe(false);expect((await access.policy(foreign.ctx,local)).policy.version).toBe(0);expect(await guarded(member.issued.token,'127.0.0.1')).toBe(true);
 });
});
