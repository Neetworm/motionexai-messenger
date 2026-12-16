import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Role } from '@motionexai/contracts';
import { TenantGuard, type AuthedRequest } from '../auth/tenant-guard';
import { SpreadsheetsService } from './spreadsheets.service';

const actor = (req: AuthedRequest) => ({ userId: req.auth!.userId, tenantId: req.auth!.tenantId, role: req.auth!.membership.role as Role });

@Controller('spreadsheets')
@UseGuards(TenantGuard)
export class SpreadsheetsController {
  constructor(private readonly spreadsheets: SpreadsheetsService) {}

  @Get()
  list(@Req() req: AuthedRequest) { return this.spreadsheets.list(actor(req)); }

  @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const title = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).title : undefined;
    return this.spreadsheets.create(actor(req), title);
  }

  @Get('members')
  searchMembers(@Req() req: AuthedRequest, @Query('q') query?: string) { return this.spreadsheets.searchMembers(actor(req), query); }

  @Get(':id')
  getSnapshot(@Req() req: AuthedRequest, @Param('id') id: string) { return this.spreadsheets.getSnapshot(actor(req), id); }

  @Patch(':id')
  rename(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const title = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).title : undefined;
    return this.spreadsheets.rename(actor(req), id, title);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Req() req: AuthedRequest, @Param('id') id: string) { return this.spreadsheets.remove(actor(req), id); }

  @Get(':id/collaborators')
  listCollaborators(@Req() req: AuthedRequest, @Param('id') id: string) { return this.spreadsheets.listCollaborators(actor(req), id); }

  @Post(':id/collaborators')
  share(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const value = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    return this.spreadsheets.share(actor(req), id, value.membershipIds, value.role);
  }

  @Patch(':id/collaborators/:membershipId')
  changeRole(@Req() req: AuthedRequest, @Param('id') id: string, @Param('membershipId') membershipId: string, @Body() body: unknown) {
    const role = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>).role : undefined;
    return this.spreadsheets.changeRole(actor(req), id, membershipId, role);
  }

  @Delete(':id/collaborators/:membershipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(@Req() req: AuthedRequest, @Param('id') id: string, @Param('membershipId') membershipId: string) { return this.spreadsheets.revoke(actor(req), id, membershipId); }

  @Post(':id/cells')
  editCell(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || (body as Record<string, unknown>).spreadsheetId !== id) throw new BadRequestException('Spreadsheet identifier must match the request path');
    return this.spreadsheets.editCell(actor(req), body);
  }
}
