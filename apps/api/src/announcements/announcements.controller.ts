import {Body,Controller,Get,Param,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import type {Role} from '@motionexai/contracts';
import {TenantGuard,type AuthedRequest} from '../auth/tenant-guard';
import {AnnouncementsService} from './announcements.service';
const actor=(req:AuthedRequest)=>({tenantId:req.auth!.tenantId,userId:req.auth!.userId,role:req.auth!.membership.role as Role});
@Controller('announcements') @UseGuards(TenantGuard)
export class AnnouncementsController {
 constructor(private readonly service:AnnouncementsService){}
 @Get() list(@Req() req:AuthedRequest,@Query('cursor') cursor:unknown,@Query('limit') limit:unknown){return this.service.list(actor(req),cursor,limit);}
 @Get('options') options(@Req() req:AuthedRequest){return this.service.options(actor(req));}
 @Get(':id') get(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.get(actor(req),id);}
 @Post() create(@Req() req:AuthedRequest,@Body() body:unknown){return this.service.create(actor(req),body);}
 @Patch(':id') edit(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:unknown){return this.service.edit(actor(req),id,body);}
 @Post(':id/actions') command(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:unknown){return this.service.command(actor(req),id,body);}
 @Get(':id/report') report(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.report(actor(req),id);}
}
