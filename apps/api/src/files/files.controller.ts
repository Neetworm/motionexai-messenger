import { Body, Controller, Delete, Get, Param, Post, Query, Req, Res, StreamableFile, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { Role, FileQuery } from '@motionexai/contracts';
import { extractBearerToken, TenantGuard, type AuthedRequest } from '../auth/tenant-guard';
import { SessionService } from '../auth/session.service';
import { InvalidSessionTokenError } from '../auth/session-token';
import { requestNetwork } from '../conditional-access/request-network';
import { FilesService, type UploadedFile as FileInput } from './files.service';
import { HARD_MAX } from './file-validation';
import { UploadConcurrencyInterceptor } from './upload-concurrency.interceptor';
const actor=(req:AuthedRequest)=>({userId:req.auth!.userId,tenantId:req.auth!.tenantId,role:req.auth!.membership.role as Role});
@Controller('files') @UseGuards(TenantGuard)
export class FilesController{
  constructor(private readonly files:FilesService,private readonly sessions:SessionService){}
  private revalidate(req:AuthedRequest){return async()=>{
    const token=extractBearerToken(req);if(!token)throw new UnauthorizedException('Authentication required');
    try{
      const {session}=await this.sessions.validate(token,requestNetwork(req));
      if(session.id!==req.auth!.sessionId||session.userId!==req.auth!.userId||session.currentTenantId!==req.auth!.tenantId)throw new UnauthorizedException('Session changed');
    }catch(e){if(e instanceof InvalidSessionTokenError)throw new UnauthorizedException('Session changed');throw e;}
  };}
  @Get('limits') limits(){return this.files.limits();}
  @Get() list(@Req() req:AuthedRequest,@Query('cursor') cursor?:string,@Query('limit') limit?:string){return this.files.list(actor(req),cursor,limit===undefined?30:Number(limit));}
  @Post('query') query(@Req() req:AuthedRequest,@Body() body:FileQuery){return this.files.list(actor(req),body?.cursor,body?.limit??30,{query:body?.query,scope:body?.scope});}
  @Post() @UseInterceptors(UploadConcurrencyInterceptor,FileInterceptor('file',{limits:{fileSize:HARD_MAX,files:1,fields:0,parts:2}}))
  upload(@Req() req:AuthedRequest,@UploadedFile() file:FileInput|undefined){return this.files.upload(actor(req),file,this.revalidate(req));}
  @Get(':id/download') async download(@Req() req:AuthedRequest,@Param('id') id:string,@Res({passthrough:true}) res:Response){
    const {name,bytes}=await this.files.download(actor(req),id,this.revalidate(req));
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','private, no-store');
    // Always force download; never render active content inline on the API origin.
    const encoded=encodeURIComponent(name).replace(/['()*]/g,c=>`%${c.charCodeAt(0).toString(16)}`);
    return new StreamableFile(bytes,{type:'application/octet-stream',disposition:`attachment; filename="download"; filename*=UTF-8''${encoded}`,length:bytes.length});
  }
  @Delete(':id') remove(@Req() req:AuthedRequest,@Param('id') id:string){return this.files.remove(actor(req),id);}
}
