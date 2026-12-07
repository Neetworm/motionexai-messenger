import { enqueueMeetingNotifications, enqueueMissed } from '../notifications/notification-intents';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Meeting, MeetingParticipant, Prisma } from '@prisma/client';
import { AuditAction, type MeetingView, type MeetingGrant, type MeetingResponse } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { AuditService } from '../auth/audit.service';
import { LiveKitService } from './livekit.service';
import { CALL_RING_MS, LEASE_MS, isUuid, parseMeeting } from './meeting-input';
export type MeetingActor = ActorContext & { sessionId: string };
import {roomName,clearLease,rotateMeetingRoom} from './room-retirement';
const view = (m: Meeting & {participants: MeetingParticipant[]}): MeetingView => ({id:m.id,tenantId:m.tenantId,title:m.title,kind:m.kind as MeetingView['kind'],status:m.status as MeetingView['status'],hostMembershipId:m.hostMembershipId,scheduledAt:m.scheduledAt.toISOString(),endedAt:m.endedAt?.toISOString()??null,conversationId:m.conversationId,participants:m.participants.map(p=>({membershipId:p.membershipId,response:p.response as MeetingResponse}))});
@Injectable()
export class MeetingsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running=false;
  private closing=false;
  private readonly logger=new Logger(MeetingsService.name);
  private lastWarning=0;
  private warnCleanup(){if(Date.now()-this.lastWarning>60000){this.lastWarning=Date.now();this.logger.warn('Meeting media cleanup requires retry; check database and LiveKit availability');}}
  constructor(private readonly prisma:PrismaService,private readonly rbac:RbacService,private readonly audit:AuditService,private readonly media:LiveKitService){}
  onModuleInit(){ this.timer=setInterval(()=>void this.sweep().catch(()=>this.warnCleanup()),5000); this.timer.unref(); }
  onModuleDestroy(){this.closing=true;if(this.timer)clearInterval(this.timer);}
  private async withActor<T>(actor:MeetingActor, fn:(tx:Prisma.TransactionClient,a:CurrentActorContext)=>Promise<T>):Promise<T>{
    return this.prisma.transactionWithTenant(actor.tenantId,async tx=>{
      const a=await this.rbac.currentActor(tx,actor);
      const session=await tx.session.findFirst({where:{id:actor.sessionId,userId:a.userId,currentTenantId:a.tenantId,revokedAt:null,expiresAt:{gt:new Date()}}});
      if(!session)throw new ForbiddenException('Active workspace session required');
      return fn(tx,a);
    });
  }
  private async getRow(tx:Prisma.TransactionClient,a:CurrentActorContext,id:string){
    if(!isUuid(id))throw new NotFoundException('Meeting not found');
    const m=await tx.meeting.findFirst({where:{tenantId:a.tenantId,id,participants:{some:{membershipId:a.membershipId,response:{not:'removed'}}}},include:{participants:true}});
    if(!m)throw new NotFoundException('Meeting not found');return m;
  }
  private own(m:Meeting & {participants:MeetingParticipant[]},a:CurrentActorContext){return m.participants.find(p=>p.membershipId===a.membershipId)!;}
  private host(m:Meeting,a:CurrentActorContext){if(m.hostMembershipId!==a.membershipId)throw new ForbiddenException('Meeting host required');}
  private open(m:Meeting){if(m.status==='ended'||m.status==='cancelled')throw new ConflictException('Meeting has ended');}
  async create(actor:MeetingActor,input:unknown){
    let b;try{b=parseMeeting(input);}catch(e){throw new BadRequestException((e as Error).message);}
    return this.withActor(actor,async(tx,a)=>{
      const ids=b.participantMembershipIds.filter(id=>id!==a.membershipId);
      if(b.kind!=='meeting'&&!ids.length)throw new BadRequestException('Select another employee');
      const active=await tx.membership.findMany({where:{tenantId:a.tenantId,id:{in:ids},status:'active'},select:{id:true}});
      if(active.length!==ids.length)throw new NotFoundException('Participant not found');
      const date=b.scheduledAt?new Date(b.scheduledAt):new Date();
      const conversation=await tx.conversation.create({data:{tenantId:a.tenantId,kind:'meeting'}});
      const m=await tx.meeting.create({data:{tenantId:a.tenantId,hostMembershipId:a.membershipId,conversationId:conversation.id,title:b.title,kind:b.kind,status:date.getTime()>Date.now()?'scheduled':'active',scheduledAt:date,room:roomName()}});
      const busy=b.kind==='meeting'?[]:await tx.meetingParticipant.findMany({where:{tenantId:a.tenantId,membershipId:{in:ids},leaseUntil:{gt:new Date()},meeting:{status:'active'},membership:{status:'active'},session:{revokedAt:null,currentTenantId:a.tenantId,expiresAt:{gt:new Date()}}},select:{membershipId:true}});
      await tx.meetingParticipant.createMany({data:[{tenantId:a.tenantId,meetingId:m.id,membershipId:a.membershipId,response:'accepted'},...ids.map(membershipId=>({tenantId:a.tenantId,meetingId:m.id,membershipId,response:busy.some(x=>x.membershipId===membershipId)?'busy':'invited'}))]});
      await enqueueMeetingNotifications(tx,a.tenantId,m.id,'meeting_invite',ids.filter(id=>!busy.some(x=>x.membershipId===id)));
      await this.audit.record(tx,a,AuditAction.MeetingCreated,m.id);
      return view(await this.getRow(tx,a,m.id));
    });
  }
  list(actor:MeetingActor,before?:string){return this.withActor(actor,async(tx,a)=>{
    if(before&&!isUuid(before))throw new BadRequestException('Invalid meeting cursor');
    // Stable UUID keyset; client presents records by scheduled time.
    const rows=await tx.meeting.findMany({where:{tenantId:a.tenantId,participants:{some:{membershipId:a.membershipId,response:{not:'removed'}}},...(before?{id:{lt:before}}:{})},include:{participants:true},orderBy:{id:'desc'},take:100});
    return rows.map(view);
  });}
  incoming(actor:MeetingActor){return this.withActor(actor,async(tx,a)=>(await tx.meeting.findMany({where:{tenantId:a.tenantId,kind:{in:['audio','video']},status:'active',createdAt:{gte:new Date(Date.now()-CALL_RING_MS)},participants:{some:{membershipId:a.membershipId,response:'invited'}}},include:{participants:true},orderBy:{createdAt:'desc'},take:20})).map(view));}
  detail(actor:MeetingActor,id:string){return this.withActor(actor,async(tx,a)=>view(await this.getRow(tx,a,id)));}
  respond(actor:MeetingActor,id:string,response:unknown){return this.withActor(actor,async(tx,a)=>{
    if(response!=='accepted'&&response!=='declined')throw new BadRequestException('Invalid response');
    const m=await this.getRow(tx,a,id);this.open(m);const p=this.own(m,a);
    if(p.response===response)return view(m);
    if(p.response!=='invited'||(m.kind!=='meeting'&&Date.now()-m.createdAt.getTime()>CALL_RING_MS))throw new ConflictException('Invitation is no longer pending');
    await tx.meetingParticipant.update({where:{tenantId_meetingId_membershipId:{tenantId:a.tenantId,meetingId:id,membershipId:a.membershipId}},data:{response}});
    await this.audit.record(tx,a,AuditAction.MeetingResponseChanged,m.id);
    return view(await this.getRow(tx,a,id));
  });}
  join(actor:MeetingActor,id:string):Promise<MeetingGrant>{return this.withActor(actor,async(tx,a)=>{
    const m=await this.getRow(tx,a,id);this.open(m);const p=this.own(m,a);
    if(p.response!=='accepted')throw new ForbiddenException('Accept the meeting invitation first');
    if(m.scheduledAt.getTime()>Date.now())throw new ConflictException('Meeting has not started');
    if(p.leaseId&&p.leaseUntil&&p.leaseUntil.getTime()>Date.now())throw new ConflictException('An existing media session is active; leave it first or wait for its lease to expire');
    const existing=await tx.meetingParticipant.findFirst({where:{tenantId:a.tenantId,membershipId:a.membershipId,meetingId:{not:id},leaseUntil:{gt:new Date()}}});
    if(existing)throw new ConflictException('Leave the other active meeting first');
    // Rotate even if the previous lease timed out before the sweeper saw it.
    let room=m.room;if(p.leaseId){room=await rotateMeetingRoom(tx,m,p.membershipId);}
    const leaseId=randomUUID(); const grant=await this.media.issue(room,a.membershipId);
    await tx.meeting.update({where:{id,tenantId:a.tenantId},data:{status:'active'}});
    await tx.meetingParticipant.update({where:{tenantId_meetingId_membershipId:{tenantId:a.tenantId,meetingId:id,membershipId:a.membershipId}},data:{leaseId,sessionId:actor.sessionId,leaseUntil:new Date(Date.now()+LEASE_MS)}});
    return {meetingId:id,tenantId:a.tenantId,room,leaseId,...grant};
  });}
  heartbeat(actor:MeetingActor,id:string,lease:unknown){return this.withActor(actor,async(tx,a)=>{
    const m=await this.getRow(tx,a,id);this.open(m);const p=this.own(m,a);
    if(!isUuid(lease)||p.response!=='accepted'||p.leaseId!==lease||p.sessionId!==actor.sessionId||!p.leaseUntil||p.leaseUntil.getTime()<=Date.now())throw new ForbiddenException('Media authorization expired; rejoin the meeting');
    await tx.meetingParticipant.update({where:{tenantId_meetingId_membershipId:{tenantId:a.tenantId,meetingId:id,membershipId:a.membershipId}},data:{leaseUntil:new Date(Date.now()+LEASE_MS)}});
    return {ok:true};
  });}
  leave(actor:MeetingActor,id:string,lease:unknown){return this.withActor(actor,async(tx,a)=>{
    const m=await this.getRow(tx,a,id);const p=this.own(m,a);
    // A LiveKit RemoveParticipant kick does not revoke its still-valid join
    // token. Rotate the room so every outstanding media grant names a retired
    // room; all remaining participants must obtain fresh grants to rejoin.
    // This deliberately favors credential revocation over seamless leave.
    if(isUuid(lease)&&p.leaseId===lease&&p.sessionId===actor.sessionId)await rotateMeetingRoom(tx,m,a.membershipId);
    return {ok:true};
  });}
  end(actor:MeetingActor,id:string){return this.withActor(actor,async(tx,a)=>{
    const m=await this.getRow(tx,a,id);this.host(m,a);if(m.status==='ended'||m.status==='cancelled')return view(m);
    await rotateMeetingRoom(tx,m,null);await tx.meeting.update({where:{id,tenantId:a.tenantId},data:{status:m.status==='scheduled'?'cancelled':'ended',endedAt:new Date()}});
    await enqueueMissed(tx,a.tenantId,{meetingId:id});
    await tx.meetingParticipant.updateMany({where:{tenantId:a.tenantId,meetingId:id,response:'invited'},data:{response:'missed'}});
    await this.audit.record(tx,a,AuditAction.MeetingEnded,id);return view(await this.getRow(tx,a,id));
  });}
  remove(actor:MeetingActor,id:string,target:unknown){return this.withActor(actor,async(tx,a)=>{
    const m=await this.getRow(tx,a,id);this.host(m,a);this.open(m);
    if(!isUuid(target)||target===a.membershipId)throw new BadRequestException('Select a non-host participant');
    const p=m.participants.find(x=>x.membershipId===target);if(!p)throw new NotFoundException('Participant not found');
    if(p.response!=='removed'){
      if(p.leaseId)await rotateMeetingRoom(tx,m,p.membershipId);
      await tx.meetingParticipant.update({where:{tenantId_meetingId_membershipId:{tenantId:a.tenantId,meetingId:id,membershipId:target}},data:{response:'removed',...clearLease}});
      await this.audit.record(tx,a,AuditAction.MeetingParticipantRemoved,id);
    }return view(await this.getRow(tx,a,id));
  });}
  /** No network operation under the authorization lock. Durable room cleanup
   * survives API restart; a failed SFU operation is retried. */
  async sweep(){if(this.running||this.closing)return;this.running=true;try{
    const orgs=await this.prisma.organization.findMany({select:{id:true,status:true}});
    for(const org of orgs){if(this.closing)break;try{
      const jobs=await this.prisma.transactionWithTenant(org.id,async tx=>{
        await this.rbac.lockTenant(tx,org.id);const now=new Date();const currentOrg=await tx.organization.findUnique({where:{id:org.id},select:{status:true}});
        const expired=await tx.meetingParticipant.findMany({where:{tenantId:org.id,leaseId:{not:null},...(currentOrg?.status==='active'?{OR:[{leaseUntil:{lte:now}},{membership:{status:{not:'active'}}},{session:{is:{OR:[{revokedAt:{not:null}},{expiresAt:{lte:now}},{currentTenantId:null},{currentTenantId:{not:org.id}}]}}}]}:{})},include:{meeting:true},take:100});
        const seen=new Set<string>();for(const p of expired){if(!seen.has(p.meetingId)){seen.add(p.meetingId);await rotateMeetingRoom(tx,p.meeting,p.membershipId);}}
        await enqueueMissed(tx,org.id,{meeting:{createdAt:{lt:new Date(Date.now()-CALL_RING_MS)}}});
        await tx.meetingParticipant.updateMany({where:{tenantId:org.id,response:'invited',meeting:{kind:{in:['audio','video']},createdAt:{lt:new Date(Date.now()-CALL_RING_MS)}}},data:{response:'missed'}});
        const unanswered=await tx.meeting.findMany({where:{tenantId:org.id,status:'active',kind:{in:['audio','video']},createdAt:{lt:new Date(Date.now()-CALL_RING_MS)}},include:{participants:true}});
        for(const m of unanswered){if(!m.participants.some(p=>p.membershipId!==m.hostMembershipId&&p.response==='accepted')){await rotateMeetingRoom(tx,m,null);await tx.meeting.update({where:{id:m.id,tenantId:org.id},data:{status:'ended',endedAt:now}});}}
        return tx.retiredMeetingRoom.findMany({where:{tenantId:org.id,retryAt:{lte:now}},take:20,orderBy:{retryAt:'asc'}});
      });
      for(let i=0;i<jobs.length;i+=4)await Promise.allSettled(jobs.slice(i,i+4).map(async job=>{let ok=false;try{await this.media.retire(job.room,job.removedIdentity);ok=true;}catch{this.warnCleanup();}
        await this.prisma.transactionWithTenant(org.id,async tx=>{
          if(ok&&job.retireUntil.getTime()<=Date.now()){
            // Keep the tombstone until every token issued for this room has
            // expired and the SFU confirms the room is gone. A later sweep
            // retries failed removals; the retired name is never reused.
            await tx.retiredMeetingRoom.deleteMany({where:{room:job.room,tenantId:org.id,retireUntil:{lte:new Date()}}});
          }else{
            await tx.retiredMeetingRoom.updateMany({where:{room:job.room,tenantId:org.id},data:{retryAt:new Date(Date.now()+(ok?5000:15000))}});
          }
        });}));
    }catch{this.warnCleanup();}}
  }finally{this.running=false;}}
}
