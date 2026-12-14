import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import type { FileAsset, Prisma } from '@prisma/client';
import type { FilePage, FileView, FileQuery } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { ObjectStorage } from './object-storage';
import { digest, maxBytes, MEDIA_TYPES, storageKey, UUID, validateFile } from './file-validation';
import { scanBytes } from './clamav';
import { fileView, readableFileWhere } from './file-access';
const messageSelect = { message:{select:{id:true,conversationId:true}} } as const;
const staleMs=60*60*1000;
const cursorFor=(f:FileAsset)=>`${f.createdAt.toISOString()}~${f.id}`;
function parseCursor(cursor?:string): Prisma.FileAssetWhereInput {
  if(cursor===undefined) return {};
  if(typeof cursor!=='string'||cursor.length>80) throw new BadRequestException('Invalid cursor');
  const [date,id,extra]=cursor.split('~');const time=new Date(date);
  if(extra!==undefined||!UUID.test(id??'')||!Number.isFinite(time.getTime())||time.toISOString()!==date) throw new BadRequestException('Invalid cursor');
  return {OR:[{createdAt:{lt:time}},{createdAt:time,id:{lt:id}}]};
}
function validId(id:string){if(!UUID.test(id))throw new NotFoundException('File not found');}
export interface UploadedFile { originalname:string; mimetype:string; buffer:Buffer; }
@Injectable()
export class FilesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger=new Logger(FilesService.name);
  private timer?:ReturnType<typeof setInterval>;
  private sweeping=false;
  private stopped=false;
  constructor(private readonly prisma:PrismaService,private readonly rbac:RbacService,private readonly storage:ObjectStorage){}
  limits(){return {maxBytes:maxBytes(),mediaTypes:MEDIA_TYPES};}
  onModuleInit(){this.timer=setInterval(()=>void this.sweep().catch(()=>this.logger.warn('File recovery sweep failed; will retry')),60000);this.timer.unref();}
  onModuleDestroy(){this.stopped=true;if(this.timer)clearInterval(this.timer);}
  async upload(actor:ActorContext,file:UploadedFile|undefined,revalidate:()=>Promise<void>):Promise<FileView>{
    if(!file)throw new BadRequestException('One file is required');
    let metadata:ReturnType<typeof validateFile>;
    try{metadata=validateFile(file.originalname,file.buffer,file.mimetype,maxBytes());}catch{throw new BadRequestException('Unsupported, unsafe, empty or oversized file');}
    await revalidate();
    // Persist recovery metadata before the first object-store write. No unverified
    // object is ever retrievable through the service, even by its uploader.
    const row=await this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);
      return tx.fileAsset.create({data:{tenantId:a.tenantId,uploaderMembershipId:a.membershipId,...metadata}});
    });
    const key=storageKey(row.tenantId,row.id);
    let result:'clean'|'infected';
    try{await this.storage.put(key,file.buffer);result=await scanBytes(file.buffer);}
    catch{await this.failUpload(row,'failed');throw new ServiceUnavailableException('Upload or malware scan unavailable; file was not released');}
    if(result==='infected'){
      await this.failUpload(row,'rejected');throw new BadRequestException('Malware detected; file rejected');
    }
    try{
      await revalidate();
      return await this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
        const a=await this.rbac.currentActor(tx,actor);
        const changed=await tx.fileAsset.updateMany({where:{id:row.id,tenantId:a.tenantId,uploaderMembershipId:a.membershipId,status:'quarantined'},data:{status:'ready'}});
        if(changed.count!==1)throw new ConflictException('Upload no longer available');
        const f=await tx.fileAsset.findFirstOrThrow({where:{id:row.id,tenantId:a.tenantId},include:messageSelect});return fileView(f,a);
      });
    }catch(e){await this.failUpload(row,'failed');throw e;}
  }
  private async failUpload(row:FileAsset,status:'failed'|'rejected'){
    // An unknown commit outcome must never remove a successfully published file.
    // Only clean a row whose quarantine->failure transition was confirmed.
    try{
      const changed=await this.prisma.transactionWithTenant(row.tenantId,async tx=>{
        await this.rbac.lockTenant(tx,row.tenantId);
        return tx.fileAsset.updateMany({where:{tenantId:row.tenantId,id:row.id,status:'quarantined'},data:{status}});
      });
      if(changed.count===1)await this.cleanup(row.tenantId,row.id);
    }catch{this.logger.warn('File cleanup pending; recovery will retry');}
  }
  async list(actor:ActorContext,cursor?:string,limit=30,filter:Pick<FileQuery,'query'|'scope'>={}):Promise<FilePage>{
    if(!Number.isInteger(limit)||limit<1||limit>100)throw new BadRequestException('Limit must be 1 to 100');
    const after=parseCursor(cursor);
    const query=filter.query??''; const scope=filter.scope??'all';
    if(typeof query!=='string'||query.length>200||query.includes('\0')||!['all','shared','private'].includes(scope))throw new BadRequestException('Invalid file query');
    const term=query.trim().replace(/[\\%_]/g,c=>'\\'+c);
    const filters:Prisma.FileAssetWhereInput={...(term?{name:{contains:term,mode:'insensitive'}}:{}),...(scope==='shared'?{message:{isNot:null}}:scope==='private'?{message:{is:null}}:{})};
    return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);
      const rows=await tx.fileAsset.findMany({where:{AND:[readableFileWhere(a),after,filters]},include:messageSelect,orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1});
      const items=rows.slice(0,limit);return {items:items.map(f=>fileView(f,a)),nextCursor:rows.length>limit?cursorFor(items[items.length-1]):null};
    });
  }
  private async authorizedReady(actor:ActorContext,id:string){
    return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);
      const f=await tx.fileAsset.findFirst({where:{AND:[readableFileWhere(a),{id,status:'ready',storageRemoved:false}]}});
      if(!f)throw new NotFoundException('File not found');return f;
    });
  }
  async download(actor:ActorContext,id:string,revalidate:()=>Promise<void>){
    validId(id);const f=await this.authorizedReady(actor,id);
    let bytes:Buffer;
    try{bytes=await this.storage.get(storageKey(f.tenantId,f.id),f.size);if(digest(bytes)!==f.sha256)throw new Error('Integrity mismatch');}
    catch{throw new ServiceUnavailableException('Stored file temporarily unavailable or failed integrity verification');}
    // Recheck after network I/O; no bytes are streamed to the client before authorization.
    await revalidate();const current=await this.authorizedReady(actor,id);
    if(current.sha256!==f.sha256||current.size!==f.size)throw new ConflictException('File changed');
    return {name:f.name,bytes};
  }
  async remove(actor:ActorContext,id:string){
    validId(id);
    await this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);
      const f=await tx.fileAsset.findFirst({where:{tenantId:a.tenantId,id,uploaderMembershipId:a.membershipId,message:{is:null}}});
      if(!f)throw new NotFoundException('File not found');
      if(f.status==='deleted'||f.status==='deleting')return;
      if(!(f.status==='ready'||(['failed','rejected'].includes(f.status)&&f.storageRemoved)))throw new ConflictException('File is still processing');
      // Shared attachments cannot be deleted independently of retained messages.
      await tx.fileAsset.update({where:{id:f.id,tenantId:a.tenantId},data:{status:'deleting',storageRemoved:false}});
    });
    try{await this.cleanup(actor.tenantId,id);}catch{throw new ServiceUnavailableException('File hidden; storage deletion will retry');}
    return {id,status:'deleted' as const};
  }
  private async cleanup(tenantId:string,id:string){
    const f=await this.prisma.transactionWithTenant(tenantId,async tx=>{
      await this.rbac.lockTenant(tx,tenantId);return tx.fileAsset.findFirst({where:{tenantId,id,status:{in:['failed','rejected','deleting']},storageRemoved:false,message:{is:null}}});
    });
    if(!f)return;
    await this.storage.remove(storageKey(tenantId,id));
    // A failed PUT may have completed after its transport timed out. Do not
    // mark recovery finished until a second deletion after the grace period.
    if(f.status==='failed'&&Date.now()-f.updatedAt.getTime()<staleMs)return;
    await this.prisma.transactionWithTenant(tenantId,async tx=>{
      await this.rbac.lockTenant(tx,tenantId);
      await tx.fileAsset.updateMany({where:{tenantId,id,status:{in:['failed','rejected','deleting']},message:{is:null}},data:{storageRemoved:true,...(f.status==='deleting'?{status:'deleted'}:{})}});
    });
  }
  /** Bounded, retryable recovery. All tenant-owned operations keep FORCE RLS.
   * No global file-table scans and no deletes of live/shared files. */
  private async sweep(){
    if(this.sweeping||this.stopped)return;this.sweeping=true;
    let failures=0;
    try{
      let after:string|undefined;
      while(!this.stopped){
        const orgs=await this.prisma.organization.findMany({where:after?{id:{gt:after}}:{},orderBy:{id:'asc'},take:50,select:{id:true}});
        if(!orgs.length)break;
        for(const {id:tenantId} of orgs){
          if(this.stopped)break;
          try{
            const rows=await this.prisma.transactionWithTenant(tenantId,async tx=>{
              await this.rbac.lockTenant(tx,tenantId);
              await tx.fileAsset.updateMany({where:{tenantId,status:'quarantined',updatedAt:{lt:new Date(Date.now()-staleMs)}},data:{status:'failed'}});
              return tx.fileAsset.findMany({where:{tenantId,storageRemoved:false,message:{is:null},OR:[{status:{in:['rejected','deleting']}},{status:'failed',updatedAt:{lt:new Date(Date.now()-staleMs)}}]},select:{id:true},orderBy:{updatedAt:'asc'},take:20});
            });
            for(const row of rows){if(this.stopped)break;try{await this.cleanup(tenantId,row.id);}catch{failures++;}}
          }catch{failures++;}
        }
        after=orgs[orgs.length-1].id;
      }
    }finally{this.sweeping=false;if(failures)this.logger.warn('File recovery has pending retries');}
  }
}
