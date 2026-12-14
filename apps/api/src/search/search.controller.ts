import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Role } from '@motionexai/contracts';
import { TenantGuard, type AuthedRequest } from '../auth/tenant-guard';
import { SearchService } from './search.service';
/** POST keeps confidential search terms out of the existing URL-based HTTP logger. */
@Controller('search') @UseGuards(TenantGuard)
export class SearchController{
  constructor(private readonly searchService:SearchService){}
  @Post() @HttpCode(200) search(@Req() req:AuthedRequest,@Body() input:unknown){
    const a=req.auth!;return this.searchService.search({tenantId:a.tenantId,userId:a.userId,role:a.membership.role as Role},input);
  }
}
