import { Body,Controller,Get,Param,Patch,Post,Query,Req,UseGuards } from '@nestjs/common';
import { TenantGuard,type AuthedRequest } from '../auth/tenant-guard';
import type { Role } from '@motionexai/contracts';
import { NotificationsService } from './notifications.service';
const actor=(req:AuthedRequest)=>({userId:req.auth!.userId,tenantId:req.auth!.tenantId,sessionId:req.auth!.sessionId,role:req.auth!.membership.role as Role});
@Controller('notifications') @UseGuards(TenantGuard)
export class NotificationsController {
 constructor(private readonly notifications:NotificationsService){}
 @Get() list(@Req() req:AuthedRequest,@Query('cursor') cursor?:string,@Query('unread') unread?:string){return this.notifications.list(actor(req),cursor,unread==='true');}
 @Post(':id/read') read(@Req() req:AuthedRequest,@Param('id') id:string){return this.notifications.read(actor(req),id);}
 @Patch('preferences') preferences(@Req() req:AuthedRequest,@Body() body:unknown){return this.notifications.updatePreferences(actor(req),body);}
}
