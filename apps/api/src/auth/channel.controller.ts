/**
 * Channel management controller (O-03).
 *
 * Typed tenant-scoped endpoints for channel administration and membership.
 * All endpoints are protected by the TenantGuard, which establishes the
 * verified tenant context and the actor's membership role.
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  AddChannelMemberRequest,
  AddChannelMemberResponse,
  ArchiveChannelResponse,
  ChannelListResponse,
  ChannelMemberListResponse,
  ChannelView,
  CreateChannelRequest,
  CreateChannelResponse,
  JoinChannelResponse,
  LeaveChannelResponse,
  RemoveChannelMemberRequest,
  RemoveChannelMemberResponse,
  UpdateChannelRequest,
  UpdateChannelResponse,
} from '@motionexai/contracts';
import type { Role } from '@motionexai/contracts';
import { TenantGuard } from './tenant-guard';
import type { AuthedRequest, RequestAuthContext } from './tenant-guard';
import { ChannelService } from './channel.service';
import type { ActorContext } from './rbac.service';

function toActor(auth: RequestAuthContext): ActorContext {
  return {
    userId: auth.userId,
    tenantId: auth.tenantId,
    role: auth.membership.role as Role,
  };
}

@Controller('channels')
@UseGuards(TenantGuard)
export class ChannelController {
  constructor(private readonly channels: ChannelService) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<ChannelListResponse> {
    const actor = toActor(req.auth!);
    const result = await this.channels.listVisible(actor);
    return result as ChannelView[];
  }

  @Post()
  async create(
    @Req() req: AuthedRequest,
    @Body() body: CreateChannelRequest,
  ): Promise<CreateChannelResponse> {
    const actor = toActor(req.auth!);
    return this.channels.create(
      actor,
      body?.name,
      body?.description,
      body?.visibility,
      body?.departmentId,
      body?.teamId,
    );
  }

  @Get(':channelId')
  async get(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
  ): Promise<ChannelView> {
    const actor = toActor(req.auth!);
    return this.channels.get(actor, channelId);
  }

  @Patch(':channelId')
  async update(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
    @Body() body: UpdateChannelRequest,
  ): Promise<UpdateChannelResponse> {
    const actor = toActor(req.auth!);
    return this.channels.update(actor, channelId, body?.name, body?.description);
  }

  @Post(':channelId/archive')
  async archive(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
  ): Promise<ArchiveChannelResponse> {
    const actor = toActor(req.auth!);
    return this.channels.archive(actor, channelId);
  }

  @Post(':channelId/join')
  async join(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
  ): Promise<JoinChannelResponse> {
    const actor = toActor(req.auth!);
    const membershipId = await this.channels.join(actor, channelId);
    return { channelId, membershipId, status: 'active' as const };
  }

  @Post(':channelId/leave')
  async leave(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
  ): Promise<LeaveChannelResponse> {
    const actor = toActor(req.auth!);
    const membershipId = await this.channels.leave(actor, channelId);
    return { channelId, membershipId, status: 'left' as const };
  }

  @Get(':channelId/members')
  async members(@Req() req: AuthedRequest, @Param('channelId') id: string): Promise<ChannelMemberListResponse> {
    return this.channels.listMembers(toActor(req.auth!), id);
  }

  @Post(':channelId/members')
  async addMember(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
    @Body() body: AddChannelMemberRequest,
  ): Promise<AddChannelMemberResponse> {
    const actor = toActor(req.auth!);
    await this.channels.addMember(actor, channelId, body?.membershipId);
    return { channelId, membershipId: body.membershipId };
  }

  @Delete(':channelId/members')
  async removeMember(
    @Req() req: AuthedRequest,
    @Param('channelId') channelId: string,
    @Body() body: RemoveChannelMemberRequest,
  ): Promise<RemoveChannelMemberResponse> {
    const actor = toActor(req.auth!);
    await this.channels.removeMember(actor, channelId, body?.membershipId);
    return { channelId, membershipId: body.membershipId };
  }
}
