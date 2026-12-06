/**
 * Department administration service (O-03).
 *
 * Tenant-scoped department management: create, list, retrieve, update,
 * archive, and member/manager assignment. All operations run inside
 * tenant-scoped transactions so RLS restricts every query to the active
 * tenant context.
 *
 * Security invariants:
 *   - Owner and admin can manage departments at the org level.
 *   - Managers can only manage explicitly assigned departments (scoped).
 *   - Employees cannot perform administrative mutations.
 *   - Department assignments reference active organization memberships.
 *   - Cross-tenant department references are impossible (RLS + composite FKs).
 *   - Archived departments are not deleted; associated teams, channels,
 *     and future message history are preserved.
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

export interface DepartmentViewResult {
  readonly departmentId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'active' | 'archived';
  readonly createdAt: number;
  readonly updatedAt: number;
}

@Injectable()
export class DepartmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /** Create a new department. Owner and admin only. */
  async create(
    actor: ActorContext,
    rawName: unknown,
    rawDescription: unknown,
  ): Promise<DepartmentViewResult> {

    const name = this.validateName(rawName);
    const description = this.validateDescription(rawDescription);

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_department');
      const department = await tx.department.create({
        data: { tenantId: actor.tenantId, name, description },
      });

      await this.audit.record(tx, authorized, 'department.created', department.id, { name });

      return this.toView(department);
    });
  }

  /** List departments for the active tenant. Any active member can list. */
  async list(actor: ActorContext): Promise<DepartmentViewResult[]> {

    const departments = await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      await this.rbac.currentActor(tx, actor);
      return tx.department.findMany({
        where: { tenantId: actor.tenantId },
        orderBy: { createdAt: 'asc' },
      });
    });

    return departments.map((d) => this.toView(d));
  }

  /** Retrieve a department by ID. */
  async get(actor: ActorContext, departmentId: string): Promise<DepartmentViewResult> {

    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }

    const department = await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      await this.rbac.currentActor(tx, actor);
      return tx.department.findUnique({
        where: { id: departmentId, tenantId: actor.tenantId },
      });
    });

    if (!department) throw new NotFoundException('Department not found');
    return this.toView(department);
  }

  /** Update a department's name and description. Owner/admin or scoped manager. */
  async update(
    actor: ActorContext,
    departmentId: string,
    rawName: unknown,
    rawDescription: unknown,
  ): Promise<DepartmentViewResult> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }

    const name = rawName !== undefined ? this.validateName(rawName) : undefined;
    const description = rawDescription !== undefined ? this.validateDescription(rawDescription) : undefined;

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      const department = await tx.department.update({
        where: { id: departmentId, tenantId: actor.tenantId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
        },
      });

      await this.audit.record(tx, authorized, 'department.updated', department.id, {
        ...(name !== undefined ? { name } : {}),
      });

      return this.toView(department);
    });
  }

  /** Archive a department safely. Does not delete associated data. */
  async archive(actor: ActorContext, departmentId: string): Promise<DepartmentViewResult> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      const department = await tx.department.update({
        where: { id: departmentId, tenantId: actor.tenantId },
        data: { status: 'archived' },
      });

      await this.audit.record(tx, authorized, 'department.archived', department.id, {});

      return this.toView(department);
    });
  }

  /** Add a department member. Requires active membership in the same tenant. */
  async addMember(actor: ActorContext, departmentId: string, membershipId: string): Promise<Role> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      // Verify the membership exists and is active in the same tenant.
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

      // Prevent duplicate.
      const existing = await tx.departmentMember.findUnique({
        where: { uq_dept_mem_dept_membership: { departmentId, membershipId }, tenantId: actor.tenantId },
      });
      if (existing) throw new BadRequestException('Member already in this department');

      await tx.departmentMember.create({
        data: { departmentId, tenantId: actor.tenantId, membershipId },
      });

      await this.audit.record(tx, authorized, 'department.member_added', departmentId, { membershipId });
      return role;
    });
  }

  /** Remove a department member. */
  async removeMember(actor: ActorContext, departmentId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      if (authorized.role === Roles.Manager) {
        const target = await tx.membership.findFirst({ where: { id: membershipId, tenantId: actor.tenantId }, select: { role: true } });
        if (target?.role !== Roles.Member) throw new ForbiddenException('Managers may remove ordinary members only');
      }
      const result = await tx.departmentMember.deleteMany({
        where: { departmentId, tenantId: actor.tenantId, membershipId },
      });
      if (result.count === 0) throw new NotFoundException('Member not in this department');

      await this.audit.record(tx, authorized, 'department.member_removed', departmentId, { membershipId });
    });
  }

  /** Add a department manager. */
  async addManager(actor: ActorContext, departmentId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_department');
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      const membership = await tx.membership.findUnique({
        where: { id: membershipId, tenantId: actor.tenantId },
        select: { id: true, status: true, role: true },
      });
      if (!membership || membership.status !== 'active') {
        throw new BadRequestException('Membership must be active in the same tenant');
      }

      if (membership.role !== Roles.Manager) throw new BadRequestException('Target must have the manager role');

      const existing = await tx.departmentManager.findUnique({
        where: { uq_dept_mgr_dept_membership: { departmentId, membershipId }, tenantId: actor.tenantId },
      });
      if (existing) throw new BadRequestException('Already a manager of this department');

      await tx.departmentManager.create({
        data: { departmentId, tenantId: actor.tenantId, membershipId },
      });

      await this.audit.record(tx, authorized, 'department.manager_added', departmentId, { membershipId });
    });
  }

  /** Remove a department manager. */
  async removeManager(actor: ActorContext, departmentId: string, membershipId: string): Promise<void> {
    if (!UUID_PATTERN.test(departmentId)) {
      throw new BadRequestException('A valid department ID (UUID) is required');
    }
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new BadRequestException('A valid membership ID (UUID) is required');
    }

    await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCan(authorized, 'manage_department');
      await this.assertDepartmentAccess(tx, authorized, departmentId);

      const result = await tx.departmentManager.deleteMany({
        where: { departmentId, tenantId: actor.tenantId, membershipId },
      });
      if (result.count === 0) throw new NotFoundException('Not a manager of this department');

      await this.audit.record(tx, authorized, 'department.manager_removed', departmentId, { membershipId });
    });
  }

  /**
   * Check that the actor can manage a specific department.
   * Owner and admin pass unconditionally. Managers must be explicitly
   * assigned as a manager of this department.
   */
  private async assertDepartmentAccess(tx: Prisma.TransactionClient, actor: CurrentActorContext, departmentId: string): Promise<void> {
    const resource = await tx.department.findFirst({
      where: { id: departmentId, tenantId: actor.tenantId, status: 'active' }, select: { id: true },
    });
    if (!resource) throw new NotFoundException('Department not found');
    if (actor.role === Roles.Owner || actor.role === Roles.Admin) return;
    if (actor.role !== Roles.Manager) throw new ForbiddenException('Manager role required');
    const assignment = await tx.departmentManager.findFirst({
      where: { tenantId: actor.tenantId, departmentId, membershipId: actor.membershipId }, select: { id: true },
    });
    if (!assignment) throw new ForbiddenException('You do not have authority over this department');
  }

  async listAssignments(actor: ActorContext, departmentId: string): Promise<OrganizationalAssignmentListResponse> {
    if (!UUID_PATTERN.test(departmentId)) throw new BadRequestException('Invalid department ID');
    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      await this.assertDepartmentAccess(tx, authorized, departmentId);
      const where = { tenantId: actor.tenantId, departmentId };
      const members = await tx.departmentMember.findMany({ where, select: { membershipId: true } });
      const managers = await tx.departmentManager.findMany({ where, select: { membershipId: true } });
      return { members: members.map(m => m.membershipId), managers: managers.map(m => m.membershipId) };
    });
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

  private toView(d: {
    id: string;
    tenantId: string;
    name: string;
    description: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }): DepartmentViewResult {
    return {
      departmentId: d.id,
      tenantId: d.tenantId,
      name: d.name,
      description: d.description,
      status: d.status as 'active' | 'archived',
      createdAt: d.createdAt.getTime(),
      updatedAt: d.updatedAt.getTime(),
    };
  }
}
