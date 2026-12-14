/**
 * Employee invitation controller (O-02).
 *
 * Typed tenant-scoped endpoints for invitation management. Listing,
 * creation, and revocation require an active membership in the tenant
 * (TenantGuard). Acceptance requires an authenticated global identity
 * with a verified email but does NOT require a prior membership.
 */
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
  Inject,
  Headers,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type {
  AcceptInvitationRequest,
  AcceptInvitationResponse,
  CreateInvitationRequest,
  CreateInvitationResponse,
  InvitationListResponse,
  InvitationView,
  RevokeInvitationResponse,
} from '@motionexai/contracts';
import type { Role } from '@motionexai/contracts';
import { TenantGuard, extractBearerToken } from './tenant-guard';
import type { AuthedRequest, RequestAuthContext } from './tenant-guard';
import { InvitationService } from './invitation.service';
import { SessionService } from './session.service';
import { TOKEN_VALIDATOR, InvalidTokenError, type TokenValidator } from './token-validator';
import { InvalidSessionTokenError } from './session-token';
import type { ActorContext } from './rbac.service';

/** Convert the guard's auth context to an actor context for RBAC. */
function toActor(auth: RequestAuthContext): ActorContext {
  return {
    userId: auth.userId,
    tenantId: auth.tenantId,
    role: auth.membership.role as Role,
  };
}

@Controller('invitations')
export class InvitationController {
  constructor(
    private readonly invitations: InvitationService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TOKEN_VALIDATOR) private readonly validator: TokenValidator,
  ) {}

  /**
   * Create a new invitation.
   *
   * Requires an active membership with create_invitation permission
   * (owner or admin). The raw invitation token is returned once in the
   * response for the inviter to share.
   */
  @Post()
  @UseGuards(TenantGuard)
  async create(
    @Req() req: AuthedRequest,
    @Body() body: CreateInvitationRequest,
  ): Promise<CreateInvitationResponse> {
    const actor = toActor(req.auth!);
    return this.invitations.create(actor, body?.email, body?.role);
  }

  /** List invitations for the active tenant. */
  @Get()
  @UseGuards(TenantGuard)
  async list(@Req() req: AuthedRequest): Promise<InvitationListResponse> {
    const actor = toActor(req.auth!);
    const result = await this.invitations.list(actor);
    return result as InvitationView[];
  }

  /** Revoke a pending invitation. */
  @Post(':invitationId/revoke')
  @UseGuards(TenantGuard)
  async revoke(
    @Req() req: AuthedRequest,
    @Param('invitationId') invitationId: string,
  ): Promise<RevokeInvitationResponse> {
    const actor = toActor(req.auth!);
    return this.invitations.revoke(actor, invitationId);
  }

  /**
   * Accept an invitation.
   *
   * Acceptance does NOT require an existing membership. The accepting
   * identity must be authenticated with a verified email that matches
   * the invitation's target email.
   *
   * This endpoint is NOT protected by TenantGuard because the accepting
   * identity may not yet have a membership in the target tenant. Instead,
   * the accepting identity is derived from the validated API session
   * (which is authenticated globally via Keycloak).
   */
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Req() req: AuthedRequest,
    @Body() body: AcceptInvitationRequest,
    @Headers('x-oidc-access-token') oidcToken?: string,
  ): Promise<AcceptInvitationResponse> {
    const token = extractBearerToken(req);
    if (!token || !oidcToken) throw new UnauthorizedException('Application session and current OIDC access token required');
    try {
      const { session } = await this.sessions.validate(token);
      const claims = await this.validator.validate(oidcToken);
      if (claims.sub !== session.keycloakSub || !claims.email || !claims.emailVerified) {
        throw new UnauthorizedException('Verified email proof must match the authenticated identity');
      }
      return await this.invitations.accept(session.userId, claims.email, claims.emailVerified, body?.token);
    } catch (err) {
      if (err instanceof InvalidSessionTokenError || err instanceof InvalidTokenError) {
        throw new UnauthorizedException('Invalid or expired authentication');
      }
      throw err;
    }
  }
}
