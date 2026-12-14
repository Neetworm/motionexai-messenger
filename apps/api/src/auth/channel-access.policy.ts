/** Shared O-03 channel authorization. O-04 must call this inside its tenant
 * transaction, using currentActor() AFTER acquiring the tenant lock.
 * Discovery is not posting authorization. No role bypasses private visibility.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Channel, Prisma } from '@prisma/client';
import { Roles } from '@motionexai/contracts';
import type { CurrentActorContext } from './rbac.service';

export function channelScopeWhere(actor: CurrentActorContext): Prisma.ChannelWhereInput {
  const assignment = { tenantId: actor.tenantId, membershipId: actor.membershipId };
  return { OR: [
    { departmentId: null, teamId: null },
    { teamId: null, department: { is: { OR: [
      { members: { some: assignment } },
      ...(actor.role === Roles.Manager ? [{ managers: { some: assignment } }] : []),
    ] } } },
    { team: { is: { OR: [
      { members: { some: assignment } },
      ...(actor.role === Roles.Manager ? [{ managers: { some: assignment } }] : []),
    ] } } },
  ] };
}

export function activeChannelWhere(): Prisma.ChannelWhereInput {
  return { status: 'active', AND: [
    { OR: [{ departmentId: null }, { department: { is: { status: 'active' } } }] },
    { OR: [{ teamId: null }, { team: { is: { status: 'active', department: { status: 'active' } } } }] },
  ] };
}

export function channelAccessWhere(actor: CurrentActorContext): Prisma.ChannelWhereInput {
  return { tenantId: actor.tenantId, OR: [
    { visibility: 'public', AND: [channelScopeWhere(actor)] },
    { visibility: 'private', channelMembers: { some: { tenantId: actor.tenantId, membershipId: actor.membershipId } } },
  ] };
}

export async function requireChannelAccess(
  tx: Prisma.TransactionClient, actor: CurrentActorContext, channelId: string,
  purpose: 'read' | 'participate' | 'post' = 'read',
): Promise<Channel> {
  const channel = await tx.channel.findFirst({ where: { id: channelId, AND: [channelAccessWhere(actor)] } });
  if (!channel) throw new NotFoundException('Channel not found');
  if (purpose !== 'read') {
    const active = await tx.channel.findFirst({ where: { id: channelId, tenantId: actor.tenantId, AND: [activeChannelWhere()] }, select: { id: true } });
    if (!active) throw new ForbiddenException('Channel or organizational scope is inactive');
  }
  if (purpose === 'post' && !channel.isDefault && !(await isChannelMember(tx, actor, channel.id))) {
    throw new ForbiddenException('Channel membership required');
  }
  return channel;
}

export async function isChannelMember(tx: Prisma.TransactionClient, actor: CurrentActorContext, channelId: string): Promise<boolean> {
  return !!(await tx.channelMember.findFirst({ where: { tenantId: actor.tenantId, channelId, membershipId: actor.membershipId }, select: { id: true } }));
}

/** Managers must retain both their current tenant role and exact scope assignment. */
export async function assertScopedChannelManager(tx: Prisma.TransactionClient, actor: CurrentActorContext, departmentId: string | null, teamId: string | null): Promise<void> {
  if (actor.role === Roles.Owner || actor.role === Roles.Admin) return;
  if (actor.role !== Roles.Manager) throw new ForbiddenException('Channel administration requires appropriate authority');
  const where = { tenantId: actor.tenantId, membershipId: actor.membershipId };
  const assignment = teamId
    ? await tx.teamManager.findFirst({ where: { ...where, teamId }, select: { id: true } })
    : departmentId ? await tx.departmentManager.findFirst({ where: { ...where, departmentId }, select: { id: true } }) : null;
  if (!assignment) throw new ForbiddenException('Channel administration requires assigned scope');
}
