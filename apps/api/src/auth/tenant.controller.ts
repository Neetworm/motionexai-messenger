/**
 * Tenant / workspace controller (M3 Flow 2 + M4 workspace provisioning).
 *
 * Routes (under the `/v1` prefix):
 *   `POST /v1/tenants`     — create a workspace (M4). Requires a valid session;
 *                            the authenticated user becomes the owner.
 *   `GET  /v1/tenants`     — list the caller's active workspaces (M4).
 *   `POST /v1/tenants/switch` — verify an active membership for the requested
 *                            tenant, bind the session to it and re-issue the
 *                            session token (M3, Flow 2).
 *
 * All endpoints require a valid application session token. The workspace id in
 * a switch response is a verified result, never an input trusted on its own.
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type {
  CreateWorkspaceRequest,
  CreateWorkspaceResponse,
  TenantSwitchRequest,
  TenantSwitchResponse,
  WorkspaceListResponse,
} from '@motionexai/contracts';
import { AuthService } from './auth.service';
import { WorkspaceService } from './workspace.service';
import { extractBearerToken } from './tenant-guard';
import { requestNetwork } from '../conditional-access/request-network';

/**
 * A valid UUID (RFC 4122, any version) as required for the `tenantId` path.
 * Validated BEFORE any database operation so malformed or missing values are
 * rejected with HTTP 400 instead of reaching the database layer.
 */
const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

@Controller('tenants')
export class TenantController {
  constructor(
    private readonly auth: AuthService,
    private readonly workspaces: WorkspaceService,
  ) {}

  /**
   * Create a workspace (M4). The authenticated user (resolved from the
   * validated session, never from the request body) becomes the owner.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Req() req: Request,
    @Body() body: CreateWorkspaceRequest,
  ): Promise<CreateWorkspaceResponse> {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Session token required');
    }
    return this.workspaces.createWorkspace(token, body?.name);
  }

  /**
   * List the workspaces the authenticated user is an active member of (M4).
   * Scoped to the caller's own user id; never exposes other users' workspaces.
   */
  @Get()
  async list(@Req() req: Request): Promise<WorkspaceListResponse> {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Session token required');
    }
    return this.workspaces.listWorkspaces(token);
  }

  /**
   * Switch to a tenant (M3, Flow 2) — verify an active membership for the
   * requested tenant, bind the session to it and re-issue the session token.
   */
  @Post('switch')
  @HttpCode(HttpStatus.OK)
  async switch(
    @Req() req: Request,
    @Body() body: TenantSwitchRequest,
  ): Promise<TenantSwitchResponse> {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Session token required');
    }
    const tenantId = body?.tenantId;
    if (!tenantId || typeof tenantId !== 'string' || !UUID_REGEX.test(tenantId)) {
      throw new BadRequestException('A valid tenantId (UUID) is required');
    }
    return this.auth.switchTenant(token, tenantId, requestNetwork(req));
  }
}
