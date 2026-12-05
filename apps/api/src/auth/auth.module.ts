/**
 * Auth module (M3).
 *
 * Owns OIDC authentication, global identity resolution, session issuance and
 * the membership-based tenant guard (ARCHITECTURE.md module table: AuthModule
 * owns session/device records and Keycloak client config; it depends on
 * contracts, config and Keycloak, and on no feature module).
 *
 * The `TokenValidator` is provided as the concrete `KeycloakTokenValidator`,
 * constructed from the validated Keycloak configuration. Tests can replace it
 * with a fake via the `TokenValidator` token.
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '../config/config.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { TenantController } from './tenant.controller';
import { MeController } from './me.controller';
import { IdentityService } from './identity.service';
import { MembershipService } from './membership.service';
import { SessionService } from './session.service';
import { WorkspaceService } from './workspace.service';
import { TenantGuard } from './tenant-guard';
import {
  KeycloakTokenValidator,
  TOKEN_VALIDATOR,
} from './token-validator';

@Module({
  controllers: [AuthController, TenantController, MeController],
  providers: [
    {
      provide: TOKEN_VALIDATOR,
      useFactory: (config: ConfigService) =>
        new KeycloakTokenValidator(config.keycloak.issuer, config.keycloak.audience),
      inject: [ConfigService],
    },
    AuthService,
    IdentityService,
    SessionService,
    MembershipService,
    WorkspaceService,
    TenantGuard,
  ],
  exports: [AuthService, SessionService, MembershipService, IdentityService, WorkspaceService, TenantGuard, TOKEN_VALIDATOR],
})
export class AuthModule {}
