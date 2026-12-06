import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Role } from '@motionexai/contracts';
import { TenantGuard, type AuthedRequest, type RequestAuthContext } from '../auth/tenant-guard';
import type { ActorContext } from '../auth/rbac.service';
import { MessagingService } from './messaging.service';
const actor = (auth: RequestAuthContext): ActorContext => ({ userId: auth.userId, tenantId: auth.tenantId, role: auth.membership.role as Role });

@Controller('messaging') @UseGuards(TenantGuard)
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}
  @Post('direct') direct(@Req() req: AuthedRequest, @Body() body: { membershipId: string }) { return this.messaging.direct(actor(req.auth!), body?.membershipId); }
  @Post('channels/:channelId/conversation') channel(@Req() req: AuthedRequest, @Param('channelId') id: string) { return this.messaging.channel(actor(req.auth!), id); }
  @Get('conversations') list(@Req() req: AuthedRequest) { return this.messaging.list(actor(req.auth!)); }
  @Post('mark-all-read') markAllRead(@Req() req: AuthedRequest) { return this.messaging.markAllRead(actor(req.auth!)); }
  @Get('conversations/:id') get(@Req() req: AuthedRequest, @Param('id') id: string) { return this.messaging.get(actor(req.auth!), id); }
  @Post('conversations/:id/messages') send(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: { clientMessageId: string; content: string; attachmentId?: string }) { return this.messaging.send(actor(req.auth!), id, body?.clientMessageId, body?.content, body?.attachmentId); }
  @Get('conversations/:id/messages') history(@Req() req: AuthedRequest, @Param('id') id: string, @Query('before') before?: string, @Query('limit') limit?: string) { return this.messaging.history(actor(req.auth!), id, before, Number(limit) || 50); }
  @Get('conversations/:id/sync') sync(@Req() req: AuthedRequest, @Param('id') id: string, @Query('after') after?: string, @Query('limit') limit?: string) { return this.messaging.sync(actor(req.auth!), id, after, Number(limit) || 100); }
  @Post('conversations/:id/receipts') async receipt(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: {state:'delivered'|'read';sequence:string}) { const receipt = await this.messaging.receipt(actor(req.auth!),id,body?.state,body?.sequence); return {conversationId:receipt.conversationId,lastDeliveredSequence:receipt.lastDeliveredSequence,lastReadSequence:receipt.lastReadSequence}; }
  @Get('unread-counts') unread(@Req() req: AuthedRequest) { return this.messaging.unread(actor(req.auth!)); }
}
