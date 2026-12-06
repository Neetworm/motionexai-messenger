/**
 * Channel administration and membership service (O-03).
 *
 * Tenant-scoped channel management: create, list (scoped to visibility),
 * retrieve (authorized), update, archive, join/leave, and member management.
 *
 * Security invariants:
 *   - All channel participation requires an active tenant membership.
 *   - Suspended organization members immediately lose channel access.
 *   - Public channels are discoverable within the permitted organization or
 *     organizational scope, but never outside the tenant.
 *   - Private channels are accessible only to explicitly authorized active
 *     channel members.
 *   - No organization role (including owner) automatically grants access to
 *     private channel content.
 *   - Department or team membership does NOT silently grant access to a
 *     private channel.
 *   - Private channel identifiers supplied by unauthorized users do not
 *     reveal private channel information.
 *   - Channel participation is enforced separately from RLS (tenant-level
 *     RLS is not sufficient for private-channel visibility).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Channel, Prisma } from '@prisma/client';
import { Roles, parseRole, type ChannelMemberListResponse } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from './rbac.service';
import { AuditService } from './audit.service';
import { activeChannelWhere, assertScopedChannelManager, channelAccessWhere, channelScopeWhere, isChannelMember, requireChannelAccess } from './channel-access.policy';

const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const MAX_NAME_LENGTH = 200;
const MAX_DESC_LENGTH = 500;

export interface ChannelViewResult {
  readonly channelId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly visibility: 'public' | 'private';
  readonly departmentId: string | null;
  readonly teamId: string | null;
  readonly isDefault: boolean;
  readonly status: 'active' | 'archived';
  readonly createdBy: string | null;
  readonly isJoined: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

@Injectable()
export class ChannelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Create a channel. Owner/admin or explicitly assigned manager.
   *
   * If both departmentId and teamId are provided, they must belong to the
   * same organizational hierarchy (same tenant, team within department).
   */
  async create(
    actor: ActorContext,
    rawName: unknown,
    rawDescription: unknown,
    rawVisibility: unknown,
    rawDepartmentId: unknown,
    rawTeamId: unknown,
  ): Promise<ChannelViewResult> {

    const name = this.validateName(rawName);
    const description = this.validateDescription(rawDescription);
    const visibility = this.validateVisibility(rawVisibility);
    let departmentId = rawDepartmentId != null ? this.validateUuid(rawDepartmentId, 'departmentId') : null;
    const teamId = rawTeamId != null ? this.validateUuid(rawTeamId, 'teamId') : null;

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);

      this.rbac.assertCan(authorized, 'manage_channel_scope');
      // Validate department scope.
      if (departmentId) {
        const dept = await tx.department.findUnique({
          where: { id: departmentId, tenantId: actor.tenantId },
          select: { id: true, status: true },
        });
        if (!dept || dept.status !== 'active') throw new NotFoundException('Department not found');
      }

      // Validate team scope and hierarchy.
      if (teamId) {
        const team = await tx.team.findUnique({
          where: { id: teamId, tenantId: actor.tenantId },
          select: { id: true, departmentId: true, status: true, department: { select: { status: true } } },
        });
        if (!team || team.status !== 'active' || team.department.status !== 'active') throw new NotFoundException('Team not found');
        // If both department and team are set, team must belong to that department.
        if (departmentId && team.departmentId !== departmentId) {
          throw new BadRequestException('Team and department must belong to the same hierarchy');
        }
        departmentId = team.departmentId;
      }

      await assertScopedChannelManager(tx, authorized, departmentId, teamId);
      const channel = await tx.channel.create({
        data: {
          tenantId: actor.tenantId,
          name,
          description,
          visibility,
          departmentId,
          teamId,
          isDefault: false,
          createdBy: authorized.userId,
        },
      });

      // Never include names, descriptions, visibility or participant IDs in tenant-wide audit.
      await this.audit.record(tx, authorized, 'channel.created', channel.id);

      // Creator is automatically a channel member.
      await tx.channelMember.create({
        data: { channelId: channel.id, tenantId: actor.tenantId, membershipId: authorized.membershipId },
      });

      if (visibility === 'public') {
        // Public scoped creation must not give the creator an implicit access bypass.
        await requireChannelAccess(tx, authorized, channel.id, 'participate');
      }
      return this.toView(channel, true);
    });
  }

  /**
   * List channels visible to the current identity.
   *
   * Public channels are visible to any active member of the tenant (within
   * their organizational scope). Private channels are visible only to
   * explicitly authorized channel members.
   */
  async listVisible(actor: ActorContext): Promise<ChannelViewResult[]> {
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channels = await tx.channel.findMany({
        where: { AND: [channelAccessWhere(authorized), activeChannelWhere()] },
        include: { channelMembers: { where: { tenantId: actor.tenantId, membershipId: authorized.membershipId }, select: { id: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return channels.map(c => this.toView(c, c.isDefault || c.channelMembers.length > 0));
    });
  }

  async get(actor: ActorContext, channelId: string): Promise<ChannelViewResult> {
    this.validateUuid(channelId, 'channelId');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await requireChannelAccess(tx, authorized, channelId);
      return this.toView(channel, channel.isDefault || await isChannelMember(tx, authorized, channelId));
    });
  }

  /** Update eligible channel metadata. Owner/admin or channel creator. */
  async update(
    actor: ActorContext,
    channelId: string,
    rawName: unknown,
    rawDescription: unknown,
  ): Promise<ChannelViewResult> {
    if (!UUID_PATTERN.test(channelId)) {
      throw new BadRequestException('A valid channel ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);

      const channel = await this.assertChannelManagement(tx, authorized, channelId);
      if (channel.isDefault) throw new ForbiddenException('The default General channel cannot be modified');
      const name = rawName !== undefined ? this.validateName(rawName) : undefined;
      const description = rawDescription !== undefined ? this.validateDescription(rawDescription) : undefined;

      const updated = await tx.channel.update({
        where: { id: channelId, tenantId: actor.tenantId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
        },
      });

      await this.audit.record(tx, authorized, 'channel.updated', updated.id);

      return this.toView(updated, await isChannelMember(tx, authorized, channelId));
    });
  }

  /** Archive an eligible channel. Default General channel is protected. */
  async archive(actor: ActorContext, channelId: string): Promise<ChannelViewResult> {
    if (!UUID_PATTERN.test(channelId)) {
      throw new BadRequestException('A valid channel ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);

      const channel = await this.assertChannelManagement(tx, authorized, channelId);
      if (channel.isDefault) throw new ForbiddenException('The default General channel cannot be archived');

      const updated = await tx.channel.update({
        where: { id: channelId, tenantId: actor.tenantId },
        data: { status: 'archived' },
      });

      await this.audit.record(tx, authorized, 'channel.archived', updated.id, {});

      return this.toView(updated, await isChannelMember(tx, authorized, channelId));
    });
  }

  /** Join an eligible public channel. */
  async join(actor: ActorContext, channelId: string): Promise<string> {
    this.validateUuid(channelId, 'channelId');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await requireChannelAccess(tx, authorized, channelId, 'participate');
      // General membership is implicit for all active members. Existing private
      // members may retry join, but no private membership can be created here.
      if (channel.isDefault || await isChannelMember(tx, authorized, channelId)) return authorized.membershipId;
      if (channel.visibility !== 'public') throw new NotFoundException('Channel not found');
      await tx.channelMember.create({ data: { channelId, tenantId: actor.tenantId, membershipId: authorized.membershipId } });
      await this.audit.record(tx, authorized, 'channel.member_added', channelId);
      return authorized.membershipId;
    });
  }

  /** Leaving removes only the caller's explicit membership, not history. */
  async leave(actor: ActorContext, channelId: string): Promise<string> {
    this.validateUuid(channelId, 'channelId');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await requireChannelAccess(tx, authorized, channelId);
      if (channel.isDefault) throw new ForbiddenException('The default General channel cannot be left');
      const result = await tx.channelMember.deleteMany({ where: { channelId, tenantId: actor.tenantId, membershipId: authorized.membershipId } });
      if (!result.count) throw new NotFoundException('Not a member of this channel');
      await this.audit.record(tx, authorized, 'channel.member_removed', channelId);
      return authorized.membershipId;
    });
  }

  /** Add a channel member (for private channels). Requires channel manager or admin. */
  async addMember(actor: ActorContext, channelId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(channelId)) {
      throw new BadRequestException('A valid channel ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await this.assertChannelManagement(tx, authorized, channelId);
      if (channel.isDefault) throw new ForbiddenException('General membership is implicit');
      this.validateUuid(membershipId, 'membershipId');

      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, status: true, role: true, userId: true },
      });
      if (!membership || membership.status !== 'active') {
        throw new BadRequestException('Membership must be active in the same tenant');
      }

      const role = parseRole(membership.role);
      if (!role) throw new BadRequestException('Invalid membership role');
      if (authorized.role === Roles.Manager && role !== Roles.Member) throw new ForbiddenException('Managers may assign ordinary members only');
      if (channel.visibility === 'public') {
        const eligible = await tx.channel.findFirst({ where: { id: channelId, tenantId: actor.tenantId, AND: [channelScopeWhere({ tenantId: actor.tenantId, userId: membership.userId, membershipId, role })] }, select: { id: true } });
        if (!eligible) throw new BadRequestException('Membership is outside channel scope');
      }
      const existing = await tx.channelMember.findUnique({
        where: { uq_channel_mem_channel_membership: { channelId, membershipId }, tenantId: actor.tenantId },
      });
      if (existing) throw new BadRequestException('Already a member of this channel');

      await tx.channelMember.create({
        data: { channelId, tenantId: actor.tenantId, membershipId },
      });

      await this.audit.record(tx, authorized, 'channel.member_added', channelId);
    });
  }

  /** Remove a channel member. Requires channel manager or admin. */
  async removeMember(actor: ActorContext, channelId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(channelId)) {
      throw new BadRequestException('A valid channel ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await this.assertChannelManagement(tx, authorized, channelId);
      if (channel.isDefault) throw new ForbiddenException('General membership is implicit');
      this.validateUuid(membershipId, 'membershipId');

      if (authorized.role === Roles.Manager) {
        const target = await tx.membership.findFirst({ where: { tenantId: actor.tenantId, id: membershipId }, select: { role: true } });
        if (target?.role !== Roles.Member) throw new ForbiddenException('Managers may remove ordinary members only');
      }
      const result = await tx.channelMember.deleteMany({
        where: { channelId, tenantId: actor.tenantId, membershipId },
      });
      if (result.count === 0) throw new NotFoundException('Not a member of this channel');

      await this.audit.record(tx, authorized, 'channel.member_removed', channelId);
    });
  }

  private async assertChannelManagement(tx: Prisma.TransactionClient, actor: CurrentActorContext, channelId: string): Promise<Channel> {
    // Visibility is evaluated before authority, including for owners/admins.
    const channel = await requireChannelAccess(tx, actor, channelId, 'participate');
    await assertScopedChannelManager(tx, actor, channel.departmentId, channel.teamId);
    if (actor.role === Roles.Manager && (channel.createdBy !== actor.userId || !(await isChannelMember(tx, actor, channelId)))) {
      throw new ForbiddenException('Only the participating channel creator may manage this channel');
    }
    return channel;
  }

  async listMembers(actor: ActorContext, channelId: string): Promise<ChannelMemberListResponse> {
    this.validateUuid(channelId, 'channelId');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const channel = await requireChannelAccess(tx, authorized, channelId);
      if (channel.isDefault) {
        const members = await tx.membership.findMany({ where: { tenantId: actor.tenantId, status: 'active' }, select: { id: true } });
        return { members: members.map(m => m.id), isImplicit: true };
      }
      const rows = await tx.channelMember.findMany({ where: { tenantId: actor.tenantId, channelId, membership: { status: 'active' } }, select: { membership: { select: { id: true, userId: true, role: true } } } });
      const members: string[] = [];
      for (const { membership } of rows) {
        const role = parseRole(membership.role);
        if (!role) continue;
        const visible = await tx.channel.findFirst({ where: { id: channelId, AND: [channelAccessWhere({ tenantId: actor.tenantId, membershipId: membership.id, userId: membership.userId, role })] }, select: { id: true } });
        if (visible) members.push(membership.id);
      }
      return { members, isImplicit: false };
    });
  }

  private validateUuid(raw: unknown, label: string): string {
    if (typeof raw !== 'string' || !UUID_PATTERN.test(raw)) {
      throw new BadRequestException(`A valid ${label} (UUID) is required`);
    }
    return raw;
  }

  private validateName(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > MAX_NAME_LENGTH) {
      throw new BadRequestException(`Name must be 1-${MAX_NAME_LENGTH} characters`);
    }
    const name = raw.trim();
    if (name.toLowerCase() === 'general') throw new BadRequestException('General is reserved');
    return name;
  }

  private validateDescription(raw: unknown): string | null {
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'string' || raw.length > MAX_DESC_LENGTH) {
      throw new BadRequestException(`Description must be at most ${MAX_DESC_LENGTH} characters`);
    }
    return raw;
  }

  private validateVisibility(raw: unknown): string {
    if (raw !== 'public' && raw !== 'private') {
      throw new BadRequestException('Visibility must be "public" or "private"');
    }
    return raw;
  }

  private toView(c: {
    id: string;
    tenantId: string;
    name: string;
    description: string | null;
    visibility: string;
    departmentId: string | null;
    teamId: string | null;
    isDefault: boolean;
    status: string;
    createdBy: string | null;
    createdAt: Date;
    updatedAt: Date;
  }, isJoined: boolean): ChannelViewResult {
    return {
      channelId: c.id,
      tenantId: c.tenantId,
      name: c.name,
      description: c.description,
      visibility: c.visibility as 'public' | 'private',
      departmentId: c.departmentId,
      teamId: c.teamId,
      isDefault: c.isDefault,
      status: c.status as 'active' | 'archived',
      createdBy: c.createdBy,
      isJoined,
      createdAt: c.createdAt.getTime(),
      updatedAt: c.updatedAt.getTime(),
    };
  }
}
