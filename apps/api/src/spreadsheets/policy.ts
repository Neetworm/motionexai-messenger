import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CellEditOperation, SpreadsheetGrantRole, SpreadsheetRole } from '@motionexai/contracts';
import type { CurrentActorContext } from '../auth/rbac.service';

export const SPREADSHEET_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SPREADSHEET_TITLE_MAX = 200;
export const SPREADSHEET_INPUT_MAX = 10_000;
export const SPREADSHEET_SHARE_MAX = 100;

export function spreadsheetId(value: unknown): string {
  if (typeof value !== 'string' || !SPREADSHEET_UUID.test(value)) throw new BadRequestException('Invalid spreadsheet identifier');
  return value.toLowerCase();
}

export function spreadsheetTitle(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('A spreadsheet title is required');
  const title = value.trim();
  if (title.length < 1 || title.length > SPREADSHEET_TITLE_MAX) throw new BadRequestException('Spreadsheet title must contain 1 to 200 characters');
  return title;
}

export function grantRole(value: unknown): SpreadsheetGrantRole {
  if (value !== 'EDITOR' && value !== 'VIEWER') throw new BadRequestException('Role must be EDITOR or VIEWER');
  return value;
}

export function memberIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > SPREADSHEET_SHARE_MAX) {
    throw new BadRequestException(`Select between 1 and ${SPREADSHEET_SHARE_MAX} workspace members`);
  }
  const ids = value.map(spreadsheetId);
  if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate membership identifiers are not allowed');
  return ids;
}

export function editOperation(value: unknown): CellEditOperation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException('A cell edit operation is required');
  const raw = value as Record<string, unknown>;
  const operationId = spreadsheetId(raw.operationId);
  const documentId = spreadsheetId(raw.spreadsheetId);
  const row = raw.row;
  const column = raw.column;
  const expectedCellVersion = raw.expectedCellVersion;
  const input = raw.input;
  if (!Number.isInteger(row) || (row as number) < 0 || (row as number) >= 200) throw new BadRequestException('Row must be between 0 and 199');
  if (!Number.isInteger(column) || (column as number) < 0 || (column as number) >= 26) throw new BadRequestException('Column must be between 0 and 25');
  if (!Number.isInteger(expectedCellVersion) || (expectedCellVersion as number) < 0 || (expectedCellVersion as number) > 2_147_483_646) throw new BadRequestException('Invalid expected cell version');
  if (typeof input !== 'string' || input.length > SPREADSHEET_INPUT_MAX) throw new BadRequestException(`Cell input must contain at most ${SPREADSHEET_INPUT_MAX} characters`);
  return { operationId, spreadsheetId: documentId, row: row as number, column: column as number, input, expectedCellVersion: expectedCellVersion as number };
}

export function spreadsheetRoleValue(value: string): SpreadsheetRole | null {
  return value === 'OWNER' || value === 'EDITOR' || value === 'VIEWER' ? value : null;
}

/** Resolve only a current, active grant; workspace administrators receive no implicit access. */
export async function spreadsheetRole(
  tx: Prisma.TransactionClient,
  actor: CurrentActorContext,
  id: string,
): Promise<SpreadsheetRole | null> {
  const document = await tx.spreadsheetDocument.findFirst({
    where: { tenantId: actor.tenantId, id },
    select: {
      ownerMembershipId: true,
      collaborators: {
        where: { tenantId: actor.tenantId, membershipId: actor.membershipId, membership: { is: { status: 'active' } } },
        select: { role: true },
      },
    },
  });
  if (!document) return null;
  if (document.ownerMembershipId === actor.membershipId) return 'OWNER';
  return spreadsheetRoleValue(document.collaborators[0]?.role ?? '');
}
