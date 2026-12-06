/**
 * Identity/tenant context controller (M3).
 *
 * `GET /v1/me` — protected by the membership-based tenant guard. Returns the
 * verified identity and the tenant context established for the request. This
 * endpoint exercises the guard end-to-end: the session token is validated, the
 * tenant is read from the server-issued session, and an active membership is
 * verified before any data is returned.
 */
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { MeResponse } from '@motionexai/contracts';
import { TenantGuard, type AuthedRequest } from './tenant-guard';
import { IdentityService } from './identity.service';

@Controller('me')
@UseGuards(TenantGuard)
export class MeController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  async me(@Req() req: AuthedRequest): Promise<MeResponse> {
    const auth = req.auth!;
    const user = await this.identity.findById(auth.userId);
      return {
        identity: {
          userId: auth.userId,
          keycloakSub: auth.keycloakSub,
          email: user?.email ?? null,
          emailVerified: user?.emailVerified ?? false,
          displayName: user?.displayName ?? auth.keycloakSub,
        },
        tenantId: auth.tenantId,
      };
  }
}
