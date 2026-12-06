/**
 * Department management controller (O-03).
 *
 * Typed tenant-scoped endpoints for department administration. All endpoints
 * are protected by the TenantGuard, which establishes the verified tenant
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
  AddDepartmentManagerRequest,
  AddDepartmentManagerResponse,
  AddDepartmentMemberRequest,
  AddDepartmentMemberResponse,
  ArchiveDepartmentResponse,
  CreateDepartmentRequest,
  CreateDepartmentResponse,
  DepartmentListResponse,
  DepartmentView,
  RemoveDepartmentManagerRequest,
  RemoveDepartmentManagerResponse,
  RemoveDepartmentMemberRequest,
  RemoveDepartmentMemberResponse,
  UpdateDepartmentRequest,
  UpdateDepartmentResponse,
} from '@motionexai/contracts';
import type { Role } from '@motionexai/contracts';
import { TenantGuard } from './tenant-guard';
import type { AuthedRequest, RequestAuthContext } from './tenant-guard';
import { DepartmentService } from './department.service';
import type { ActorContext } from './rbac.service';

function toActor(auth: RequestAuthContext): ActorContext {
  return {
    userId: auth.userId,
    tenantId: auth.tenantId,
    role: auth.membership.role as Role,
  };
}

@Controller('departments')
@UseGuards(TenantGuard)
export class DepartmentController {
  constructor(private readonly departments: DepartmentService) {}

  @Get()
  async list(@Req() req: AuthedRequest): Promise<DepartmentListResponse> {
    const actor = toActor(req.auth!);
    const result = await this.departments.list(actor);
    return result as DepartmentView[];
  }

  @Post()
  async create(
    @Req() req: AuthedRequest,
    @Body() body: CreateDepartmentRequest,
  ): Promise<CreateDepartmentResponse> {
    const actor = toActor(req.auth!);
    const result = await this.departments.create(actor, body?.name, body?.description);
    return result as unknown as CreateDepartmentResponse;
  }

  @Get(':departmentId')
  async get(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
  ): Promise<DepartmentView> {
    const actor = toActor(req.auth!);
    return this.departments.get(actor, departmentId);
  }

  @Patch(':departmentId')
  async update(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
    @Body() body: UpdateDepartmentRequest,
  ): Promise<UpdateDepartmentResponse> {
    const actor = toActor(req.auth!);
    return this.departments.update(actor, departmentId, body?.name, body?.description);
  }

  @Post(':departmentId/archive')
  async archive(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
  ): Promise<ArchiveDepartmentResponse> {
    const actor = toActor(req.auth!);
    const result = await this.departments.archive(actor, departmentId);
    return result as unknown as ArchiveDepartmentResponse;
  }

  @Get(':departmentId/assignments')
  async assignments(@Req() req: AuthedRequest, @Param('departmentId') id: string): Promise<OrganizationalAssignmentListResponse> {
    return this.departments.listAssignments(toActor(req.auth!), id);
  }

  @Post(':departmentId/members')
  async addMember(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
    @Body() body: AddDepartmentMemberRequest,
  ): Promise<AddDepartmentMemberResponse> {
    const actor = toActor(req.auth!);
    const role = await this.departments.addMember(actor, departmentId, body?.membershipId);
    return { departmentId, membershipId: body.membershipId, role };
  }

  @Delete(':departmentId/members')
  async removeMember(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
    @Body() body: RemoveDepartmentMemberRequest,
  ): Promise<RemoveDepartmentMemberResponse> {
    const actor = toActor(req.auth!);
    await this.departments.removeMember(actor, departmentId, body?.membershipId);
    return { departmentId, membershipId: body.membershipId };
  }

  @Post(':departmentId/managers')
  async addManager(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
    @Body() body: AddDepartmentManagerRequest,
  ): Promise<AddDepartmentManagerResponse> {
    const actor = toActor(req.auth!);
    await this.departments.addManager(actor, departmentId, body?.membershipId);
    return { departmentId, membershipId: body.membershipId };
  }

  @Delete(':departmentId/managers')
  async removeManager(
    @Req() req: AuthedRequest,
    @Param('departmentId') departmentId: string,
    @Body() body: RemoveDepartmentManagerRequest,
  ): Promise<RemoveDepartmentManagerResponse> {
    const actor = toActor(req.auth!);
    await this.departments.removeManager(actor, departmentId, body?.membershipId);
    return { departmentId, membershipId: body.membershipId };
  }
}
