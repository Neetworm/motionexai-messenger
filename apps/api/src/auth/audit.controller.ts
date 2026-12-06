import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { parseRole, type AuditEvent } from '@motionexai/contracts';
import { ForbiddenException } from '@nestjs/common';
import { TenantGuard, type AuthedRequest } from './tenant-guard';
import { AuditService } from './audit.service';

@Controller('audit-events')
@UseGuards(TenantGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Req() req: AuthedRequest, @Query('limit') rawLimit?: string): Promise<AuditEvent[]> {
    const auth = req.auth!;
    const role = parseRole(auth.membership.role);
    if (!role) throw new ForbiddenException('Unknown membership role');
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new BadRequestException('limit must be an integer between 1 and 200');
    return this.audit.list({ userId: auth.userId, tenantId: auth.tenantId, role }, limit);
  }
}
