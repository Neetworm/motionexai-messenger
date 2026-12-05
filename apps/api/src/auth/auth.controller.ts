/**
 * Authentication controller (M3).
 *
 * `GET  /v1/auth/session` — validate an OIDC token (Authorization: Bearer)
 *                           against Keycloak and issue an API session token.
 * `POST /v1/auth/logout`  — revoke the caller's API session.
 *
 * The OIDC token and the API session token are distinct: the client sends the
 * Keycloak OIDC token to the session endpoint, and receives back an API-issued
 * session token used for subsequent requests.
 */
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionResponse } from '@motionexai/contracts';
import { AuthService } from './auth.service';
import { extractBearerToken } from './tenant-guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('session')
  async session(@Req() req: Request): Promise<SessionResponse> {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('OIDC token required');
    }
    return this.auth.getSession(token);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request): Promise<void> {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Session token required');
    }
    await this.auth.logout(token);
  }
}
