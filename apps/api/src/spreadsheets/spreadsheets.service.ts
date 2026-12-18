import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, SpreadsheetDocument, SpreadsheetOutboxEvent } from '@prisma/client';
import { AuditAction, type CellEditOperation, type CellEditResult, type SpreadsheetCell, type SpreadsheetCollaborator, type SpreadsheetGrantRole, type SpreadsheetMemberOption, type SpreadsheetRole, type SpreadsheetSnapshot, type SpreadsheetSummary } from '@motionexai/contracts';
import { AuditService } from '../auth/audit.service';
import { RbacService, type ActorContext, type CurrentActorContext } from '../auth/rbac.service';
import { PrismaService } from '../database/prisma.service';
import { spreadsheetId, spreadsheetRole, spreadsheetTitle, editOperation, grantRole, memberIds } from './policy';

const iso = (value: Date) => value.toISOString();
const cellView = (cell: { row: number; column: number; input: string; version: number }): SpreadsheetCell => ({ row: cell.row, column: cell.column, input: cell.input, version: cell.version });
const summary = (row: SpreadsheetDocument, role: SpreadsheetRole): SpreadsheetSummary => ({ id: row.id, title: row.title, ownerMembershipId: row.ownerMembershipId, role, updatedAt: iso(row.updatedAt), revision: row.revision });

type ActorWithSession = ActorContext & { sessionId: string };
export type SpreadsheetOutbox = Pick<SpreadsheetOutboxEvent, 'id' | 'tenantId' | 'spreadsheetId' | 'eventType' | 'payload' | 'revision' | 'attempts'>;

@Injectable()
export class SpreadsheetsService {
  constructor(private readonly db: PrismaService, private readonly rbac: RbacService, private readonly audit: AuditService) {}

  private run<T>(actor: ActorContext, work: (tx: Prisma.TransactionClient, current: CurrentActorContext) => Promise<T>): Promise<T> {
    return this.db.transactionWithTenant(actor.tenantId, async tx => work(tx, await this.rbac.currentActor(tx, actor)));
  }

  private async document(tx: Prisma.TransactionClient, actor: CurrentActorContext, rawId: unknown): Promise<{ row: SpreadsheetDocument; role: SpreadsheetRole }> {
    const id = spreadsheetId(rawId);
    const row = await tx.spreadsheetDocument.findFirst({ where: { tenantId: actor.tenantId, id } });
    const role = row ? await spreadsheetRole(tx, actor, id) : null;
    if (!row || !role) throw new NotFoundException('Spreadsheet not found');
    return { row, role };
  }

  private requireOwner(role: SpreadsheetRole): void {
    if (role !== 'OWNER') throw new ForbiddenException('Spreadsheet ownership is required for this operation');
  }

  private requireEditor(role: SpreadsheetRole): void {
    if (role === 'VIEWER') throw new ForbiddenException('Viewer access cannot edit spreadsheet cells');
  }

  async list(actor: ActorContext): Promise<SpreadsheetSummary[]> {
    return this.run(actor, async (tx, current) => {
      const rows = await tx.spreadsheetDocument.findMany({
        where: {
          tenantId: current.tenantId,
          OR: [
            { ownerMembershipId: current.membershipId },
            { collaborators: { some: { tenantId: current.tenantId, membershipId: current.membershipId, membership: { is: { status: 'active' } } } } },
          ],
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        include: { collaborators: { where: { tenantId: current.tenantId, membershipId: current.membershipId }, select: { role: true } } },
      });
      return rows.map(row => summary(row, row.ownerMembershipId === current.membershipId ? 'OWNER' : row.collaborators[0]?.role === 'EDITOR' ? 'EDITOR' : 'VIEWER'));
    });
  }

  async create(actor: ActorContext, rawTitle: unknown): Promise<SpreadsheetSummary> {
    const title = spreadsheetTitle(rawTitle);
    return this.run(actor, async (tx, current) => {
      const row = await tx.spreadsheetDocument.create({ data: { tenantId: current.tenantId, ownerMembershipId: current.membershipId, title } });
      await this.audit.record(tx, current, AuditAction.SpreadsheetCreated, row.id, {});
      return summary(row, 'OWNER');
    });
  }

  async getSnapshot(actor: ActorContext, rawId: unknown): Promise<SpreadsheetSnapshot> {
    return this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, rawId);
      const cells = await tx.spreadsheetCell.findMany({ where: { tenantId: current.tenantId, spreadsheetId: row.id }, orderBy: [{ row: 'asc' }, { column: 'asc' }] });
      return { document: summary(row, role), rowCount: 200, columnCount: 26, cells: cells.map(cellView) };
    });
  }

  async rename(actor: ActorContext, rawId: unknown, rawTitle: unknown): Promise<SpreadsheetSummary> {
    const title = spreadsheetTitle(rawTitle);
    return this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, rawId);
      this.requireOwner(role);
      const updated = await tx.spreadsheetDocument.update({ where: { id: row.id }, data: { title } });
      await this.audit.record(tx, current, AuditAction.SpreadsheetRenamed, row.id, {});
      return summary(updated, 'OWNER');
    });
  }

  async remove(actor: ActorContext, rawId: unknown): Promise<void> {
    await this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, rawId);
      this.requireOwner(role);
      await this.audit.record(tx, current, AuditAction.SpreadsheetDeleted, row.id, {});
      await tx.spreadsheetDocument.delete({ where: { id: row.id } });
    });
  }

  async searchMembers(actor: ActorContext, rawQuery: unknown): Promise<SpreadsheetMemberOption[]> {
    if (typeof rawQuery !== 'string' || rawQuery.trim().length < 2 || rawQuery.trim().length > 80) throw new BadRequestException('Search must contain 2 to 80 characters');
    const query = rawQuery.trim();
    return this.run(actor, async (tx, current) => {
      const rows = await tx.membership.findMany({
        where: { tenantId: current.tenantId, status: 'active', user: { is: { OR: [{ displayName: { contains: query, mode: 'insensitive' } }, { emailVerified: true, email: { contains: query, mode: 'insensitive' } }] } } },
        orderBy: [{ user: { displayName: 'asc' } }, { id: 'asc' }],
        take: 25,
        select: { id: true, user: { select: { displayName: true, email: true, emailVerified: true } } },
      });
      return rows.map(row => ({ membershipId: row.id, displayName: row.user.displayName, ...(row.user.emailVerified && row.user.email ? { email: row.user.email } : {}) }));
    });
  }

  private async collaboratorsInTransaction(tx: Prisma.TransactionClient, tenantId: string, spreadsheetIdValue: string): Promise<SpreadsheetCollaborator[]> {
    const row = await tx.spreadsheetDocument.findFirst({
      where: { tenantId, id: spreadsheetIdValue },
      include: {
        owner: { include: { user: { select: { displayName: true, email: true, emailVerified: true } } } },
        collaborators: { orderBy: [{ createdAt: 'asc' }, { membershipId: 'asc' }], include: { membership: { include: { user: { select: { displayName: true, email: true, emailVerified: true } } } } } },
      },
    });
    if (!row) throw new NotFoundException('Spreadsheet not found');
    return [
      { membershipId: row.ownerMembershipId, displayName: row.owner.user.displayName, ...(row.owner.user.emailVerified && row.owner.user.email ? { email: row.owner.user.email } : {}), role: 'OWNER' as const },
      ...row.collaborators.map(grant => ({ membershipId: grant.membershipId, displayName: grant.membership.user.displayName, ...(grant.membership.user.emailVerified && grant.membership.user.email ? { email: grant.membership.user.email } : {}), role: grant.role as SpreadsheetGrantRole })),
    ];
  }

  async listCollaborators(actor: ActorContext, rawId: unknown): Promise<SpreadsheetCollaborator[]> {
    return this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, rawId);
      this.requireOwner(role);
      return this.collaboratorsInTransaction(tx, current.tenantId, row.id);
    });
  }

  async share(actor: ActorContext, rawId: unknown, rawMembershipIds: unknown, rawRole: unknown): Promise<SpreadsheetCollaborator[]> {
    const ids = memberIds(rawMembershipIds);
    const role = grantRole(rawRole);
    return this.run(actor, async (tx, current) => {
      const { row, role: actorRole } = await this.document(tx, current, rawId);
      this.requireOwner(actorRole);
      if (ids.includes(row.ownerMembershipId)) throw new BadRequestException('The spreadsheet owner cannot be added as a collaborator');
      const members = await tx.membership.findMany({ where: { tenantId: current.tenantId, status: 'active', id: { in: ids } }, select: { id: true } });
      if (members.length !== ids.length) throw new BadRequestException('One or more selected members are unavailable');
      const newRecipients: Array<{ membershipId: string; eventKey: string }> = [];
      for (const membershipId of ids) {
        const existing = await tx.spreadsheetCollaborator.findUnique({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } } });
        if (existing?.role === role) continue;
        if (existing) await tx.spreadsheetCollaborator.update({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } }, data: { role } });
        else {
          await tx.spreadsheetCollaborator.create({ data: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId, role } });
          newRecipients.push({ membershipId, eventKey: `spreadsheet_shared:${randomUUID().replaceAll('-', '')}` });
        }
        await this.audit.record(tx, current, existing ? AuditAction.SpreadsheetRoleChanged : AuditAction.SpreadsheetShared, row.id, { membershipId, role });
        await tx.spreadsheetOutboxEvent.create({ data: { tenantId: current.tenantId, spreadsheetId: row.id, actorMembershipId: current.membershipId, eventType: 'permission_changed', payload: { type: 'permission_changed', spreadsheetId: row.id, membershipId, role } } });
      }
      if (newRecipients.length) await tx.notificationJob.createMany({
        data: newRecipients.map(({ membershipId, eventKey }) => ({ tenantId: current.tenantId, membershipId, spreadsheetId: row.id, kind: 'spreadsheet_shared', eventKey })),
        skipDuplicates: true,
      });
      return this.collaboratorsInTransaction(tx, current.tenantId, row.id);
    });
  }

  async changeRole(actor: ActorContext, rawId: unknown, rawMembershipId: unknown, rawRole: unknown): Promise<SpreadsheetCollaborator> {
    const membershipId = spreadsheetId(rawMembershipId);
    const role = grantRole(rawRole);
    return this.run(actor, async (tx, current) => {
      const { row, role: actorRole } = await this.document(tx, current, rawId);
      this.requireOwner(actorRole);
      if (membershipId === row.ownerMembershipId) throw new ForbiddenException('The spreadsheet owner cannot be changed');
      const grant = await tx.spreadsheetCollaborator.findUnique({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } } });
      if (!grant) throw new NotFoundException('Spreadsheet collaborator not found');
      if (grant.role !== role) {
        await tx.spreadsheetCollaborator.update({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } }, data: { role } });
        await this.audit.record(tx, current, AuditAction.SpreadsheetRoleChanged, row.id, { membershipId, role });
        await tx.spreadsheetOutboxEvent.create({ data: { tenantId: current.tenantId, spreadsheetId: row.id, actorMembershipId: current.membershipId, eventType: 'permission_changed', payload: { type: 'permission_changed', spreadsheetId: row.id, membershipId, role } } });
      }
      return (await this.collaboratorsInTransaction(tx, current.tenantId, row.id)).find(person => person.membershipId === membershipId)!;
    });
  }

  async revoke(actor: ActorContext, rawId: unknown, rawMembershipId: unknown): Promise<void> {
    const membershipId = spreadsheetId(rawMembershipId);
    await this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, rawId);
      this.requireOwner(role);
      if (membershipId === row.ownerMembershipId) throw new ForbiddenException('The sole spreadsheet owner cannot be removed');
      const grant = await tx.spreadsheetCollaborator.findUnique({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } } });
      if (!grant) throw new NotFoundException('Spreadsheet collaborator not found');
      await tx.spreadsheetCollaborator.delete({ where: { tenantId_spreadsheetId_membershipId: { tenantId: current.tenantId, spreadsheetId: row.id, membershipId } } });
      await this.audit.record(tx, current, AuditAction.SpreadsheetAccessRevoked, row.id, { membershipId });
      await tx.spreadsheetOutboxEvent.create({ data: { tenantId: current.tenantId, spreadsheetId: row.id, actorMembershipId: current.membershipId, eventType: 'access_revoked', payload: { spreadsheetId: row.id, membershipId } } });
    });
  }

  async editCell(actor: ActorContext, rawOperation: unknown): Promise<CellEditResult> {
    const operation: CellEditOperation = editOperation(rawOperation);
    const payloadHash = createHash('sha256').update(JSON.stringify(operation)).digest('hex');
    return this.run(actor, async (tx, current) => {
      const { row, role } = await this.document(tx, current, operation.spreadsheetId);
      this.requireEditor(role);
      const prior = await tx.spreadsheetEditOperation.findUnique({ where: { tenantId_operationId: { tenantId: current.tenantId, operationId: operation.operationId } } });
      if (prior) {
        if (prior.membershipId !== current.membershipId || prior.spreadsheetId !== row.id || prior.payloadHash !== payloadHash) throw new ConflictException({ code: 'OPERATION_ID_REUSED', message: 'Operation ID was already used by another actor or for a different cell edit' });
        return prior.result as unknown as CellEditResult;
      }
      const cellKey = { tenantId: current.tenantId, spreadsheetId: row.id, row: operation.row, column: operation.column };
      const priorCell = await tx.spreadsheetCell.findUnique({ where: { tenantId_spreadsheetId_row_column: cellKey } });
      const version = priorCell?.version ?? 0;
      if (version !== operation.expectedCellVersion) throw new ConflictException({
        code: 'CELL_VERSION_CONFLICT',
        message: 'Cell changed since it was read; synchronize before retrying',
        details: [
          { field: 'expectedCellVersion', message: String(operation.expectedCellVersion) },
          { field: 'currentCellVersion', message: String(version) },
          { field: 'revision', message: String(row.revision) },
        ],
      });
      const nextCell = await tx.spreadsheetCell.upsert({
        where: { tenantId_spreadsheetId_row_column: cellKey },
        create: { ...cellKey, input: operation.input, version: version + 1 },
        update: { input: operation.input, version: version + 1 },
      });
      const updatedDocument = await tx.spreadsheetDocument.update({ where: { id: row.id }, data: { revision: { increment: 1 } } });
      const result: CellEditResult = { operationId: operation.operationId, spreadsheetId: row.id, cell: cellView(nextCell), revision: updatedDocument.revision };
      await tx.spreadsheetEditOperation.create({ data: { tenantId: current.tenantId, operationId: operation.operationId, spreadsheetId: row.id, membershipId: current.membershipId, payloadHash, result: result as unknown as Prisma.InputJsonValue } });
      await tx.spreadsheetOutboxEvent.create({ data: {
        tenantId: current.tenantId,
        spreadsheetId: row.id,
        actorMembershipId: current.membershipId,
        eventType: 'cell_updated',
        revision: result.revision,
        payload: { type: 'cell_updated', spreadsheetId: row.id, operationId: operation.operationId, actorMembershipId: current.membershipId, cell: { row: result.cell.row, column: result.cell.column, input: result.cell.input, version: result.cell.version }, revision: result.revision } as unknown as Prisma.InputJsonValue,
      } });
      const recipients = await tx.membership.findMany({
        where: {
          tenantId: current.tenantId,
          status: 'active',
          id: { not: current.membershipId },
          OR: [
            { id: row.ownerMembershipId },
            { spreadsheetCollaborations: { some: { tenantId: current.tenantId, spreadsheetId: row.id } } },
          ],
        },
        select: { id: true },
      });
      if (recipients.length) {
        // One durable alert per recipient and spreadsheet per five-minute window.
        // The unique (tenant,membership,eventKey) constraint deduplicates retries.
        const window = Math.floor(Date.now() / 300_000);
        const eventKey = `spreadsheet_changed:${row.id}:${window}`;
        await tx.notificationJob.createMany({
          data: recipients.map(({ id }) => ({ tenantId: current.tenantId, membershipId: id, spreadsheetId: row.id, kind: 'spreadsheet_changed', eventKey })),
          skipDuplicates: true,
        });
      }
      return result;
    });
  }

  /** A callback is invoked synchronously while the authorization tenant lock is held.
   * Revocation cannot commit between this authorization decision and Socket.IO emit. */
  async emitIfAuthorized(actor: ActorWithSession, rawId: unknown, emit: (role: SpreadsheetRole) => void): Promise<boolean> {
    const id = spreadsheetId(rawId);
    return this.db.transactionWithTenant(actor.tenantId, async tx => {
      const current = await this.rbac.currentActor(tx, actor);
      const session = await tx.session.findFirst({ where: { id: actor.sessionId, userId: actor.userId, currentTenantId: actor.tenantId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } });
      if (!session) throw new ForbiddenException('Active workspace session required');
      const role = await spreadsheetRole(tx, current, id);
      if (!role) return false;
      emit(role);
      return true;
    });
  }

  /** Emit an access-loss signal while the tenant authorization lock is held. */
  async emitAccessState(actor: ActorWithSession, rawId: unknown, emit: (role: SpreadsheetRole | null) => void): Promise<void> {
    const id = spreadsheetId(rawId);
    await this.db.transactionWithTenant(actor.tenantId, async tx => {
      const current = await this.rbac.currentActor(tx, actor);
      const session = await tx.session.findFirst({ where: { id: actor.sessionId, userId: actor.userId, currentTenantId: actor.tenantId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } });
      if (!session) throw new ForbiddenException('Active workspace session required');
      emit(await spreadsheetRole(tx, current, id));
    });
  }

  /** Resolve a target member's current grant under the same lock used by sharing writes. */
  async emitPermissionState(actor: ActorWithSession, rawId: unknown, rawMembershipId: unknown, emit: (role: SpreadsheetRole | null) => void): Promise<void> {
    const id = spreadsheetId(rawId);
    const membershipId = spreadsheetId(rawMembershipId);
    await this.db.transactionWithTenant(actor.tenantId, async tx => {
      const current = await this.rbac.currentActor(tx, actor);
      const session = await tx.session.findFirst({ where: { id: actor.sessionId, userId: actor.userId, currentTenantId: actor.tenantId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } });
      if (!session) throw new ForbiddenException('Active workspace session required');
      const document = await tx.spreadsheetDocument.findFirst({
        where: { tenantId: current.tenantId, id },
        select: { ownerMembershipId: true, collaborators: { where: { tenantId: current.tenantId, membershipId, membership: { is: { status: 'active' } } }, select: { role: true } } },
      });
      const role = !document ? null : document.ownerMembershipId === membershipId ? 'OWNER' : document.collaborators[0]?.role as SpreadsheetGrantRole | undefined ?? null;
      emit(role);
    });
  }

  async pendingEvents(tenantId: string): Promise<SpreadsheetOutbox[]> {
    return this.db.transactionWithTenant(tenantId, tx => tx.spreadsheetOutboxEvent.findMany({ where: { tenantId, processedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50 }));
  }

  async markEventProcessed(tenantId: string, id: string): Promise<void> {
    await this.db.transactionWithTenant(tenantId, tx => tx.spreadsheetOutboxEvent.updateMany({ where: { tenantId, id, processedAt: null }, data: { processedAt: new Date(), attempts: { increment: 1 } } }).then(() => undefined));
  }
}
