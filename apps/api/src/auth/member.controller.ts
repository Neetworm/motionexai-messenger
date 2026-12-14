/**
 * Organization member administration controller (O-02).
 *
 * Typed tenant-scoped endpoints for member management. All endpoints are
 * protected by the TenantGuard, which establishes the verified tenant
 * context and the actor's membership role. Authorization is enforced by the
 * RbacService using the centralized permission policy.
 */
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type {
  ChangeMemberRoleRequest,
  ChangeMemberRoleResponse,
  MemberListResponse,
  MemberProfile,
  ReactivateMemberResponse,
  RevokeMemberResponse,
  SuspendMemberResponse,
} from '@motionexai/contracts';
import type { Role } from '@motionexai/contracts';
import { TenantGuard } from './tenant-guard';
import type { AuthedRequest, RequestAuthContext } from './tenant-guard';
import { MemberService } from './member.service';
import type { ActorContext } from './rbac.service';

/** Convert the guard's auth context to an actor context for RBAC. */
function toActor(auth: RequestAuthContext): ActorContext {
  return {
    userId: auth.userId,
    tenantId: auth.tenantId,
    role: auth.membership.role as Role,
  };
}

@Controller('members')
@UseGuards(TenantGuard)
export class MemberController {
  constructor(private readonly members: MemberService) {}

  /** List all members of the active tenant. */
  @Get()
  async list(@Req() req: AuthedRequest): Promise<MemberListResponse> {
    const actor = toActor(req.auth!);
    const result = await this.members.listMembers(actor);
    return result as MemberProfile[];
  }

  /** Retrieve a single member by membership ID. */
  @Get(':membershipId')
  async get(
    @Req() req: AuthedRequest,
    @Param('membershipId') membershipId: string,
  ): Promise<MemberProfile> {
    const actor = toActor(req.auth!);
    return this.members.getMember(actor, membershipId);
  }

  /** Change a member's role. */
  @Patch(':membershipId/role')
  async changeRole(
    @Req() req: AuthedRequest,
    @Param('membershipId') membershipId: string,
    @Body() body: ChangeMemberRoleRequest,
  ): Promise<ChangeMemberRoleResponse> {
    const actor = toActor(req.auth!);
    return this.members.changeRole(actor, membershipId, body?.role);
  }

  /** Suspend a member. */
  @Post(':membershipId/suspend')
  async suspend(
    @Req() req: AuthedRequest,
    @Param('membershipId') membershipId: string,
  ): Promise<SuspendMemberResponse> {
    const actor = toActor(req.auth!);
    return this.members.suspend(actor, membershipId);
  }

  /** Reactivate a suspended member. */
  @Post(':membershipId/reactivate')
  async reactivate(
    @Req() req: AuthedRequest,
    @Param('membershipId') membershipId: string,
  ): Promise<ReactivateMemberResponse> {
    const actor = toActor(req.auth!);
    return this.members.reactivate(actor, membershipId);
  }

  /** Permanently revoke a workspace membership while preserving its history. */
  @Post(':membershipId/revoke')
  async revoke(
    @Req() req: AuthedRequest,
    @Param('membershipId') membershipId: string,
  ): Promise<RevokeMemberResponse> {
    return this.members.revoke(toActor(req.auth!), membershipId);
  }
}
