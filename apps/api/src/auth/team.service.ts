/**
 * Team administration service (O-03).
 *
 * Tenant-scoped team management: create, list, retrieve, update, archive,
 * and member/manager assignment. Teams belong to a department within the
 * same tenant. All operations run inside tenant-scoped transactions so RLS
 * restricts every query to the active tenant context.
 *
 * Security invariants:
 *   - Owner and admin can manage teams at the org level.
 *   - Managers can only manage explicitly assigned teams (scoped).
 *   - Employees cannot perform administrative mutations.
 *   - Cross-tenant team references are impossible (RLS + composite FKs).
 *   - Cross-tenant member assignments are impossible (composite FK to memberships).
 *   - Suspended memberships cannot be assigned.
 *   - Duplicate membership assignments are prevented (unique constraints).
 *   - Team manager assignment does not elevate the tenant-level role.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Roles, parseRole, type Role, type OrganizationalAssignmentListResponse } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext, type CurrentActorContext } from './rbac.service';
import { AuditService } from './audit.service';

const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const MAX_NAME_LENGTH = 200;
const MAX_DESC_LENGTH = 500;

export interface TeamViewResult {
  readonly teamId: string;
  readonly tenantId: string;
  readonly departmentId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active' | 'archived';
  readonly createdAt: number;
  readonly updatedAt: number;
}

@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /** Create a new team within a department. Owner and admin only. */
  async create(
    actor: ActorContext,
    rawDepartmentId: unknown,
    rawName: unknown,
    rawDescription: unknown,
  ): Promise<TeamViewResult> {

    const departmentId = this.validateUuid(rawDepartmentId, 'departmentId');
    const name = this.validateName(rawName);
    const description = this.validateDescription(rawDescription);

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_team');

      // Verify the department exists and belongs to the same tenant.
      const department = await tx.department.findUnique({
        where: { id: departmentId, tenantId: actor.tenantId },
        select: { id: true, status: true },
      });
      if (!department || department.status !== 'active') throw new NotFoundException('Department not found');

      const team = await tx.team.create({
        data: { tenantId: actor.tenantId, departmentId, name, description },
      });

      await this.audit.record(tx, authorized, 'team.created', team.id, {
        departmentId,
        name,
      });

      return this.toView(team);
    });
  }

  /** List teams for the active tenant. Any active member can list. */
  async list(actor: ActorContext): Promise<TeamViewResult[]> {

    const teams = await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      await this.rbac.currentActor(tx, actor);
      return tx.team.findMany({
        where: { tenantId: actor.tenantId },
        orderBy: { createdAt: 'asc' },
      });
    });

    return teams.map((t) => this.toView(t));
  }

  /** Retrieve a team by ID. */
  async get(actor: ActorContext, teamId: string): Promise<TeamViewResult> {

    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }

    const team = await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      await this.rbac.currentActor(tx, actor);
      return tx.team.findUnique({
        where: { id: teamId, tenantId: actor.tenantId },
      });
    });

    if (!team) throw new NotFoundException('Team not found');
    return this.toView(team);
  }

  /** Update a team's name and description. Owner/admin or scoped manager. */
  async update(
    actor: ActorContext,
    teamId: string,
    rawName: unknown,
    rawDescription: unknown,
  ): Promise<TeamViewResult> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }

    const name = rawName !== undefined ? this.validateName(rawName) : undefined;
    const description = rawDescription !== undefined ? this.validateDescription(rawDescription) : undefined;

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertTeamAccess(tx, authorized, teamId);

      const team = await tx.team.update({
        where: { id: teamId, tenantId: actor.tenantId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
        },
      });

      await this.audit.record(tx, authorized, 'team.updated', team.id, {
        ...(name !== undefined ? { name } : {}),
      });

      return this.toView(team);
    });
  }

  /** Archive a team safely. Does not delete associated data. */
  async archive(actor: ActorContext, teamId: string): Promise<TeamViewResult> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertTeamAccess(tx, authorized, teamId);

      const team = await tx.team.update({
        where: { id: teamId, tenantId: actor.tenantId },
        data: { status: 'archived' },
      });

      await this.audit.record(tx, authorized, 'team.archived', team.id, {});

      return this.toView(team);
    });
  }

  /** Add a team member. Requires active membership in the same tenant. */
  async addMember(actor: ActorContext, teamId: string, membershipId: string): Promise<Role> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertTeamAccess(tx, authorized, teamId);

      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, status: true, role: true },
      });
      if (!membership || membership.status !== 'active') {
        throw new BadRequestException('Membership must be active in the same tenant');
      }

      const role = parseRole(membership.role);
      if (!role) throw new BadRequestException('Invalid membership role');
      if (authorized.role === Roles.Manager && role !== Roles.Member) throw new ForbiddenException('Managers may assign ordinary members only');

      const existing = await tx.teamMember.findUnique({
        where: { uq_team_mem_team_membership: { teamId, membershipId }, tenantId: actor.tenantId },
      });
      if (existing) throw new BadRequestException('Member already in this team');

      await tx.teamMember.create({
        data: { teamId, tenantId: actor.tenantId, membershipId },
      });

      await this.audit.record(tx, authorized, 'team.member_added', teamId, { membershipId });
      return role;
    });
  }

  /** Remove a team member. */
  async removeMember(actor: ActorContext, teamId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertTeamAccess(tx, authorized, teamId);

      if (authorized.role === Roles.Manager) {
        const target = await tx.membership.findFirst({ where: { id: membershipId, tenantId: actor.tenantId }, select: { role: true } });
        if (target?.role !== Roles.Member) throw new ForbiddenException('Managers may remove ordinary members only');
      }
      const result = await tx.teamMember.deleteMany({
        where: { teamId, tenantId: actor.tenantId, membershipId },
      });
      if (result.count === 0) throw new NotFoundException('Member not in this team');

      await this.audit.record(tx, authorized, 'team.member_removed', teamId, { membershipId });
    });
  }

  /** Add a team manager. */
  async addManager(actor: ActorContext, teamId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_team');
      await this.assertTeamAccess(tx, authorized, teamId);

      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, status: true, role: true },
      });
      if (!membership || membership.status !== 'active') {
        throw new BadRequestException('Membership must be active in the same tenant');
      }

      if (membership.role !== Roles.Manager) throw new BadRequestException('Target must have the manager role');

      const existing = await tx.teamManager.findUnique({
        where: { uq_team_mgr_team_membership: { teamId, membershipId }, tenantId: actor.tenantId },
      });
      if (existing) throw new BadRequestException('Already a manager of this team');

      await tx.teamManager.create({
        data: { teamId, tenantId: actor.tenantId, membershipId },
      });

      await this.audit.record(tx, authorized, 'team.manager_added', teamId, { membershipId });
    });
  }

  /** Remove a team manager. */
  async removeManager(actor: ActorContext, teamId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(teamId)) {
      throw new BadRequestException('A valid team ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_team');
      await this.assertTeamAccess(tx, authorized, teamId);

      const result = await tx.teamManager.deleteMany({
        where: { teamId, tenantId: actor.tenantId, membershipId },
      });
      if (result.count === 0) throw new NotFoundException('Not a manager of this team');

      await this.audit.record(tx, authorized, 'team.manager_removed', teamId, { membershipId });
    });
  }

  /**
   * Check that the actor can manage a specific team.
   * Owner and admin pass unconditionally. Managers must be explicitly
   * assigned as a manager of this team.
   */
  private async assertTeamAccess(tx: Prisma.TransactionClient, actor: CurrentActorContext, teamId: string): Promise<void> {
    const resource = await tx.team.findFirst({
      where: { id: teamId, tenantId: actor.tenantId, status: 'active', department: { status: 'active' } }, select: { id: true },
    });
    if (!resource) throw new NotFoundException('Team not found');
    if (actor.role === Roles.Owner || actor.role === Roles.Admin) return;
    if (actor.role !== Roles.Manager) throw new ForbiddenException('Manager role required');
    const assignment = await tx.teamManager.findFirst({
      where: { tenantId: actor.tenantId, teamId, membershipId: actor.membershipId }, select: { id: true },
    });
    if (!assignment) throw new ForbiddenException('You do not have authority over this team');
  }

  async listAssignments(actor: ActorContext, teamId: string): Promise<OrganizationalAssignmentListResponse> {
    if (!UUID_PATTERN.test(teamId)) throw new BadRequestException('Invalid team ID');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertTeamAccess(tx, authorized, teamId);
      const where = { tenantId: actor.tenantId, teamId };
      const members = await tx.teamMember.findMany({ where, select: { membershipId: true } });
      const managers = await tx.teamManager.findMany({ where, select: { membershipId: true } });
      return { members: members.map(m => m.membershipId), managers: managers.map(m => m.membershipId) };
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
    return raw.trim();
  }

  private validateDescription(raw: unknown): string | null {
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'string' || raw.length > MAX_DESC_LENGTH) {
      throw new BadRequestException(`Description must be at most ${MAX_DESC_LENGTH} characters`);
    }
    return raw;
  }

  private toView(t: {
    id: string;
    tenantId: string;
    departmentId: string;
    name: string;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }): TeamViewResult {
    return {
      teamId: t.id,
      tenantId: t.tenantId,
      departmentId: t.departmentId,
      name: t.name,
      description: t.description,
      status: t.status as 'active' | 'archived',
      createdAt: t.createdAt.getTime(),
      updatedAt: t.updatedAt.getTime(),
    };
  }
}
