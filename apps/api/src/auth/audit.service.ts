/**
 * Security audit event service (O-02).
 *
 * Persists audit events for member role changes, suspensions, reactivations,
 * and invitation lifecycle events. Audit records never include credentials,
 * invitation secrets, or other sensitive data.
 *
 * Successful mutations and their corresponding audit events are written
 * atomically within the same transaction-scoped tenant context.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Roles, type AuditEvent, type AuditActionValue } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import type { ActorContext } from './rbac.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record an audit event within a transaction.
   *
   * Must be called inside a tenant-scoped transaction (via
   * `transactionWithTenant`) so RLS permits the INSERT. The event is written
   * in the same transaction as the mutation it describes, guaranteeing
   * atomicity.
   */
  async record(
    tx: Prisma.TransactionClient,
    actor: ActorContext,
    action: AuditActionValue,
    targetId: string,
    metadata: Record<string, string> = {},
  ): Promise<void> {
    const meta = JSON.stringify(metadata);

    await tx.auditEvent.create({
      data: {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action,
        targetId,
        metadata: meta || null,
      },
    });
  }

  /**
   * List audit events for the active tenant.
   *
   * Runs inside a tenant-scoped transaction so RLS restricts results to the
   * active tenant context.
   */
  async list(actor: ActorContext, limit = 50): Promise<AuditEvent[]> {
    if (actor.role !== Roles.Owner && actor.role !== Roles.Admin) throw new ForbiddenException('Audit access requires owner or admin');
    const rows = await this.prisma.transactionWithTenant(actor.tenantId, (tx) =>
      tx.auditEvent.findMany({ where: { tenantId: actor.tenantId }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(1, limit), 200) }),
    );
    return rows.map((row) => ({ id: row.id, tenantId: row.tenantId, actorUserId: row.actorUserId,
      action: row.action as AuditActionValue, targetId: row.targetId,
      createdAt: row.createdAt.getTime(), metadata: row.metadata ? JSON.parse(row.metadata) as Record<string, string> : {},
    }));
  }
}
