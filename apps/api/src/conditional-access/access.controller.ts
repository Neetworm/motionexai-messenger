import {Body,Controller,Get,Param,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import type {Role} from '@motionexai/contracts';
import {TenantGuard,type AuthedRequest} from '../auth/tenant-guard';
import {AccessService} from './access.service';
import {requestNetwork} from './request-network';
import type {AccessContext} from './access-enforcement';
const actor=(req:AuthedRequest):AccessContext=>({tenantId:req.auth!.tenantId,userId:req.auth!.userId,sessionId:req.auth!.sessionId,expectedTenantId:req.auth!.tenantId,role:req.auth!.membership.role as Role});
@Controller('access') @UseGuards(TenantGuard)
export class AccessController {
 constructor(private readonly access:AccessService){}
 @Get('policy') policy(@Req() req:AuthedRequest){return this.access.policy(actor(req),requestNetwork(req));}
 @Patch('policy') update(@Req() req:AuthedRequest,@Body() body:unknown){return this.access.update(actor(req),requestNetwork(req),body);}
 @Get('sessions') list(@Req() req:AuthedRequest,@Query('cursor') cursor?:string){return this.access.list(actor(req),requestNetwork(req),cursor);}
 @Post('sessions/:id/revoke') revoke(@Req() req:AuthedRequest,@Param('id') id:string){return this.access.revoke(actor(req),requestNetwork(req),id);}
}
