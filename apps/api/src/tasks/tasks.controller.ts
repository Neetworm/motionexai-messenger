import {Body,Controller,Get,Param,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import type {Role} from '@motionexai/contracts';
import {TenantGuard,type AuthedRequest} from '../auth/tenant-guard';
import {TasksService} from './tasks.service';
const actor=(req:AuthedRequest)=>({tenantId:req.auth!.tenantId,userId:req.auth!.userId,role:req.auth!.membership.role as Role});
@Controller('tasks') @UseGuards(TenantGuard)
export class TasksController {
 constructor(private readonly service:TasksService){}
 @Get() list(@Req() req:AuthedRequest,@Query() query:unknown){return this.service.list(actor(req),query);}
 @Get('options') options(@Req() req:AuthedRequest){return this.service.options(actor(req));}
 @Get(':id') get(@Req() req:AuthedRequest,@Param('id') id:string){return this.service.get(actor(req),id);}
 @Post() create(@Req() req:AuthedRequest,@Body() body:unknown){return this.service.create(actor(req),body);}
 @Patch(':id') edit(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:unknown){return this.service.edit(actor(req),id,body);}
 @Post(':id/actions') command(@Req() req:AuthedRequest,@Param('id') id:string,@Body() body:unknown){return this.service.command(actor(req),id,body);}
 @Get(':id/history') history(@Req() req:AuthedRequest,@Param('id') id:string,@Query('before') before:unknown,@Query('limit') limit:unknown){return this.service.history(actor(req),id,before,limit);}
}
