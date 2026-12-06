import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { TenantGuard, type AuthedRequest } from '../auth/tenant-guard';
import { MeetingsService, type MeetingActor } from './meetings.service';
import type { Role } from '@motionexai/contracts';
const actor=(req:AuthedRequest):MeetingActor=>({userId:req.auth!.userId,tenantId:req.auth!.tenantId,sessionId:req.auth!.sessionId,role:req.auth!.membership.role as Role});
@Controller('meetings') @UseGuards(TenantGuard)
export class MeetingsController {
 constructor(private readonly service:MeetingsService){}
 @Get() list(@Req() req:AuthedRequest,@Query('before') before?:string){return this.service.list(actor(req),before);}
 @Get('incoming') incoming(@Req() req:AuthedRequest){return this.service.incoming(actor(req));}
 @Post() create(@Req() req:AuthedRequest,@Body() body:unknown){return this.service.create(actor(req),body);}
 @Get(':id') detail(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.detail(actor(req),id);}
 @Post(':id/respond') respond(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:{response?:unknown}){return this.service.respond(actor(req),id,body?.response);}
 @Post(':id/join') join(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.join(actor(req),id);}
 @Post(':id/heartbeat') heartbeat(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:{leaseId?:unknown}){return this.service.heartbeat(actor(req),id,body?.leaseId);}
 @Post(':id/leave') leave(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:{leaseId?:unknown}){return this.service.leave(actor(req),id,body?.leaseId);}
 @Post(':id/end') end(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.end(actor(req),id);}
 @Post(':id/remove') remove(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:{membershipId?:unknown}){return this.service.remove(actor(req),id,body?.membershipId);}
}
