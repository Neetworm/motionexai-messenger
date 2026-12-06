/**
 * Team management controller (O-03).
 *
 * Typed tenant-scoped endpoints for team administration. All endpoints are
 * protected by the TenantGuard, which establishes the verified tenant
 * context and the actor's membership role.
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
  OrganizationalAssignmentListResponse,
  AddTeamManagerRequest,
  AddTeamManagerResponse,
  AddTeamMemberRequest,
  AddTeamMemberResponse,
  ArchiveTeamResponse,
  CreateTeamRequest,
  CreateTeamResponse,
  RemoveTeamManagerRequest,
  RemoveTeamManagerResponse,
  RemoveTeamMemberRequest,
  RemoveTeamMemberResponse,
  TeamListResponse,
  TeamView,
  UpdateTeamRequest,
  UpdateTeamResponse,
} from '@motionexai/contracts';
import type { Role } from '@motionexai/contracts';
import { TenantGuard } from './tenant-guard';
import type { AuthedRequest, RequestAuthContext } from './tenant-guard';
import { TeamService } from './team.service';
import type { ActorContext } from './rbac.service';

function toActor(auth: RequestAuthContext): ActorContext {
  return {
    userId: auth.userId,
    tenantId: auth.tenantId,
    role: auth.membership.role as Role,
  };
}

@Controller('teams')
@UseGuards(TenantGuard)
export class TeamController {
  constructor(private readonly teams: TeamService) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<TeamListResponse> {
    const actor = toActor(req.auth!);
    const result = await this.teams.list(actor);
    return result as TeamView[];
  }

  @Post()
  async create(
    @Req() req: AuthedRequest,
    @Body() body: CreateTeamRequest,
  ): Promise<CreateTeamResponse> {
    const actor = toActor(req.auth!);
    const result = await this.teams.create(actor, body?.departmentId, body?.name, body?.description);
    return result as unknown as CreateTeamResponse;
  }

  @Get(':teamId')
  async get(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
  ): Promise<TeamView> {
    const actor = toActor(req.auth!);
    return this.teams.get(actor, teamId);
  }

  @Patch(':teamId')
  async update(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
    @Body() body: UpdateTeamRequest,
  ): Promise<UpdateTeamResponse> {
    const actor = toActor(req.auth!);
    return this.teams.update(actor, teamId, body?.name, body?.description);
  }

  @Post(':teamId/archive')
  async archive(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
  ): Promise<ArchiveTeamResponse> {
    const actor = toActor(req.auth!);
    const result = await this.teams.archive(actor, teamId);
    return result as unknown as ArchiveTeamResponse;
  }

  @Get(':teamId/assignments')
  async assignments(@Req() req: AuthedRequest, @Param('teamId') id: string): Promise<OrganizationalAssignmentListResponse> {
    return this.teams.listAssignments(toActor(req.auth!), id);
  }

  @Post(':teamId/members')
  async addMember(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
    @Body() body: AddTeamMemberRequest,
  ): Promise<AddTeamMemberResponse> {
    const actor = toActor(req.auth!);
    const role = await this.teams.addMember(actor, teamId, body?.membershipId);
    return { teamId, membershipId: body.membershipId, role };
  }

  @Delete(':teamId/members')
  async removeMember(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
    @Body() body: RemoveTeamMemberRequest,
  ): Promise<RemoveTeamMemberResponse> {
    const actor = toActor(req.auth!);
    await this.teams.removeMember(actor, teamId, body?.membershipId);
    return { teamId, membershipId: body.membershipId };
  }

  @Post(':teamId/managers')
  async addManager(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
    @Body() body: AddTeamManagerRequest,
  ): Promise<AddTeamManagerResponse> {
    const actor = toActor(req.auth!);
    await this.teams.addManager(actor, teamId, body?.membershipId);
    return { teamId, membershipId: body.membershipId };
  }

  @Delete(':teamId/managers')
  async removeManager(
    @Req() req: AuthedRequest,
    @Param('teamId') teamId: string,
    @Body() body: RemoveTeamManagerRequest,
  ): Promise<RemoveTeamManagerResponse> {
    const actor = toActor(req.auth!);
    await this.teams.removeManager(actor, teamId, body?.membershipId);
    return { teamId, membershipId: body.membershipId };
  }
}
