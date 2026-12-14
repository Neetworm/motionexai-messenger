/** Requires real PostgreSQL, a private disposable S3 bucket and ClamAV.
 * Never uses DATABASE_URL or the active demo database. */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import type { FileView } from '@motionexai/contracts';
import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, Observable } from 'rxjs';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../database/test-database';
import { RbacService,type ActorContext } from '../../auth/rbac.service';
import { AuditService } from '../../auth/audit.service';
import { ChannelService } from '../../auth/channel.service';
import { MessagingService } from '../../messaging/messaging.service';
import { FilesService } from '../files.service';
import { ObjectStorage } from '../object-storage';
import { storageKey } from '../file-validation';
import { UploadConcurrencyInterceptor } from '../upload-concurrency.interceptor';
const enabled=process.env.O05_RUN_INTEGRATION==='1';
const run= randomUUID();
const revalidate=async()=>{}; // tests exercise the actual locked membership service; HTTP auth separately verified locally.
const sample=(name='sample.txt',text='authorized attachment')=>({originalname:name,mimetype:'text/plain',buffer:Buffer.from(text)});
describe.skipIf(!enabled)('O05A real PostgreSQL/S3/ClamAV',()=>{
  let db:PrismaService, migrator:PrismaClient, storage:ObjectStorage, files:FilesService, messaging:MessagingService, channels:ChannelService;
  let owner:ActorContext,employee:ActorContext,admin:ActorContext,foreign:ActorContext,employeeId:string,foreignId:string;
  const orgs:string[]=[],users:string[]=[];let safe=false;
  async function org(label:string){const row=await db.organization.create({data:{name:`O05 ${label}`,slug:`o05-${run}-${label}`}});orgs.push(row.id);return row.id;}
  async function member(tenantId:string,role:ActorContext['role'],label:string){const u=await db.user.create({data:{keycloakSub:`o05-${run}-${label}`,displayName:label,email:`${run}-${label}@example.invalid`,emailVerified:true}});users.push(u.id);const m=await db.transactionWithTenant(tenantId,tx=>tx.membership.create({data:{tenantId,userId:u.id,role}}));return {actor:{tenantId,userId:u.id,role},membershipId:m.id};}
  beforeAll(async()=>{
    const runtime=process.env.DATABASE_URL, migration=process.env.DATABASE_MIGRATION_URL;
    if(!runtime||!migration)throw new Error('Both process-scoped isolated database URLs are required');
    if(!/^motionexai-o10-test-[a-z0-9-]+$/.test(process.env.FILE_S3_BUCKET??''))throw new Error('Refusing non-O10 test storage bucket');
    db=new PrismaService({datasourceUrl:runtime});migrator=new PrismaClient({datasourceUrl:migration});
    await Promise.all([db.$connect(),migrator.$connect()]);
    await assertIsolatedTestDatabase(db,migrator);
    safe=true;
    const rbac=new RbacService();storage=new ObjectStorage();files=new FilesService(db,rbac,storage);messaging=new MessagingService(db,rbac);channels=new ChannelService(db,rbac,new AuditService(db));
    const a=await org('a'), b=await org('b');owner=(await member(a,'owner','owner')).actor;const e=await member(a,'member','employee');employee=e.actor;employeeId=e.membershipId;admin=(await member(a,'admin','admin')).actor;const f=await member(b,'owner','foreign');foreign=f.actor;foreignId=f.membershipId;
  },60000);
  afterAll(async()=>{
    try{if(safe&&db&&migrator)for(const tenantId of orgs){
      const rows=await db.transactionWithTenant(tenantId,tx=>tx.fileAsset.findMany({where:{tenantId},select:{id:true}}));
      // Never delete unrelated objects, and retain recovery metadata if storage cleanup fails.
      for(const row of rows)await storage.remove(storageKey(tenantId,row.id));
      await migrator.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('app.tenant_id',${tenantId},true)`;await tx.message.deleteMany({where:{tenantId}});await tx.fileAsset.deleteMany({where:{tenantId}});await tx.messageReceipt.deleteMany({where:{tenantId}});await tx.conversation.deleteMany({where:{tenantId}});await tx.channelMember.deleteMany({where:{tenantId}});await tx.channel.deleteMany({where:{tenantId}});await tx.auditEvent.deleteMany({where:{tenantId}});await tx.membership.deleteMany({where:{tenantId}});await tx.organization.delete({where:{id:tenantId}});});
    }if(safe&&users.length)await migrator.user.deleteMany({where:{id:{in:users}}});}finally{storage?.onModuleDestroy();await db?.$disconnect();await migrator?.$disconnect();}
  },120000);
  it('real upload, scan, authenticated retrieval, pagination and ownership restrictions',async()=>{
    const f=await files.upload(owner,sample('original.txt'),revalidate);expect(f.status).toBe('ready');expect((await files.download(owner,f.id,revalidate)).bytes.equals(sample().buffer)).toBe(true);
    await expect(files.download(employee,f.id,revalidate)).rejects.toMatchObject({status:404});await expect(files.download(admin,f.id,revalidate)).rejects.toMatchObject({status:404});await expect(files.download(foreign,f.id,revalidate)).rejects.toMatchObject({status:404});await expect(files.remove(employee,f.id)).rejects.toMatchObject({status:404});
    const second=await files.upload(owner,sample('second.txt'),revalidate);const p=await files.list(owner,undefined,1);expect(p.items.length).toBe(1);expect(p.nextCursor).not.toBeNull();const next=await files.list(owner,p.nextCursor!,1);expect(next.items[0].id).not.toBe(p.items[0].id);
    await files.remove(owner,second.id);await expect(files.download(owner,second.id,revalidate)).rejects.toMatchObject({status:404});
  },120000);
  it('attaches a clean file in the existing message transaction; retry, history, sync and denial',async()=>{
    const f=await files.upload(owner,sample('direct.txt'),revalidate);const c=await messaging.direct(owner,employeeId);const uuid=randomUUID();
    const first=await messaging.send(owner,c.id,uuid,'Attachment',f.id);const again=await messaging.send(owner,c.id,uuid,'Attachment',f.id);expect(first.id).toBe(again.id);expect(first.attachment?.id).toBe(f.id);expect((await messaging.history(employee,c.id)).find(m=>m.id===first.id)?.attachment?.id).toBe(f.id);expect((await messaging.sync(employee,c.id)).items.some(m=>m.attachment?.id===f.id)).toBe(true);
    expect((await files.download(employee,f.id,revalidate)).bytes.equals(sample().buffer)).toBe(true);await expect(files.download(admin,f.id,revalidate)).rejects.toMatchObject({status:404});await expect(files.download(foreign,f.id,revalidate)).rejects.toMatchObject({status:404});await expect(files.remove(owner,f.id)).rejects.toMatchObject({status:404});await expect(messaging.send(owner,c.id,uuid,'Attachment')).rejects.toMatchObject({status:409});await expect(messaging.send(owner,c.id,randomUUID(),'Duplicate attachment',f.id)).rejects.toMatchObject({status:404});
    const state=await db.transactionWithTenant(owner.tenantId,async tx=>({messages:await tx.message.count({where:{tenantId:owner.tenantId,attachmentId:f.id}}),events:await tx.outboxEvent.count({where:{tenantId:owner.tenantId,messageId:first.id}})}));expect(state).toEqual({messages:1,events:1});
  },120000);
  it('private channel attachment access is removed with membership, including an unrelated admin',async()=>{
    const ch=await channels.create(owner,`Private ${run}`,null,'private',null,null);await channels.addMember(owner,ch.channelId,employeeId);const c=await messaging.channel(owner,ch.channelId);
    const f=await files.upload(owner,sample('private.txt'),revalidate);await messaging.send(owner,c.id,randomUUID(),'Private attachment',f.id);
    expect((await files.list(employee)).items.some(x=>x.id===f.id)).toBe(true);await expect(files.download(admin,f.id,revalidate)).rejects.toMatchObject({status:404});
    await channels.removeMember(owner,ch.channelId,employeeId);await expect(files.download(employee,f.id,revalidate)).rejects.toMatchObject({status:404});expect((await files.list(employee)).items.some(x=>x.id===f.id)).toBe(false);
    // A file cannot be assigned using a foreign tenant membership.
    await expect(db.transactionWithTenant(owner.tenantId,tx=>tx.fileAsset.create({data:{tenantId:owner.tenantId,uploaderMembershipId:foreignId,name:'invalid.txt',size:1,mediaType:'text/plain',sha256:'0'.repeat(64)}}))).rejects.toThrow();
  },120000);
  it('invalid files are rejected; scanner failure and EICAR remain inaccessible',async()=>{
    await expect(files.upload(owner,sample('bad.exe'),revalidate)).rejects.toMatchObject({status:400});
    const old=process.env.CLAMAV_PORT;try{process.env.CLAMAV_PORT='1';await expect(files.upload(owner,sample('unavailable.txt'),revalidate)).rejects.toMatchObject({status:503});}finally{if(old===undefined)delete process.env.CLAMAV_PORT;else process.env.CLAMAV_PORT=old;}
    // Harmless standard EICAR scanner test signature; not executable malware.
    const eicar='X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
    await expect(files.upload(owner,sample('eicar.txt',eicar),revalidate)).rejects.toMatchObject({status:400});
    const rows=(await files.list(owner,undefined,100)).items;for(const name of ['unavailable.txt','eicar.txt']){const f=rows.find(x=>x.name===name);expect(f).toBeDefined();expect(f?.status).toBe(name==='eicar.txt'?'rejected':'failed');await expect(files.download(owner,f!.id,revalidate)).rejects.toMatchObject({status:404});}
  },120000);
  it('bounds concurrent uploads while actual storage and ClamAV scans are in flight',async()=>{
    const limiter=new UploadConcurrencyInterceptor();let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve;});
    const upload=(index:number)=>lastValueFrom(limiter.intercept({} as ExecutionContext,{handle:()=>new Observable<FileView>(subscriber=>{
      void (async()=>{try{const file=await files.upload(owner,sample(`parallel-${index}.txt`),revalidate);await hold;subscriber.next(file);subscriber.complete();}catch(error){subscriber.error(error);}})();
    })} as CallHandler<FileView>));
    const active=[0,1,2,3].map(upload);let rejection:unknown;
    try{await lastValueFrom(limiter.intercept({} as ExecutionContext,{handle:()=>{throw new Error('Rejected upload reached Multer/service');}}));}catch(error){rejection=error;}
    expect(rejection).toBeInstanceOf(HttpException);expect((rejection as HttpException).getStatus()).toBe(429);
    release();const uploaded=await Promise.all(active);expect(uploaded.every(file=>file.status==='ready')).toBe(true);
    for(const file of uploaded)await files.remove(owner,file.id);
  },120000);
  it('runtime cannot see metadata without tenant context and cannot download after suspension',async()=>{
    expect(await db.fileAsset.count({where:{tenantId:owner.tenantId}})).toBe(0);
    const [table]=await db.$queryRaw<{relrowsecurity:boolean;relforcerowsecurity:boolean;owner:string}[]>`SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='file_assets'::regclass`;
    expect(table.relrowsecurity).toBe(true);expect(table.relforcerowsecurity).toBe(true);expect(table.owner).not.toBe('motionexai_app');
    await db.transactionWithTenant(employee.tenantId,tx=>tx.membership.update({where:{id:employeeId,tenantId:employee.tenantId},data:{status:'suspended'}}));await expect(files.list(employee)).rejects.toMatchObject({status:403});
  });
});
