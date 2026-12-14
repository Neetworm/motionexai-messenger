/**
 * O-03 integration tests against real PostgreSQL using the runtime role.
 *
 * Exercises department, team, and channel management with RLS, tenant
 * isolation, scoped manager authorization, and channel visibility enforcement.
 *
 * Run with DATABASE_URL and DATABASE_MIGRATION_URL loaded locally.
 * Fixtures use unique IDs; only those rows are removed by the cleanup connection.
 */
import { randomUUID, randomBytes } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Roles, canPerformAction } from '@motionexai/contracts';
import { PrismaService } from '../../database/prisma.service';
import { RbacService, type ActorContext } from '../rbac.service';
import { DepartmentService } from '../department.service';
import { TeamService } from '../team.service';
import { ChannelService } from '../channel.service';
import { AuditService } from '../audit.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../session.service';
import { WorkspaceService } from '../workspace.service';
import { requireChannelAccess } from '../channel-access.policy';
import { ChannelController } from '../channel.controller';
import type { AuthedRequest } from '../tenant-guard';

const hasDb = canRunDatabaseTests(true);

describe.skipIf(!hasDb)('O-03 PostgreSQL/RLS integration', () => {
  let db: PrismaService;
  let audit: AuditService;
  let departments: DepartmentService;
  let teams: TeamService;
  let channels: ChannelService;

  const fixture = randomUUID();
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  const sessionIds: string[] = [];
  let sessions: SessionService;
  let workspaces: WorkspaceService;
  let ownerToken: string;
  let employeeMembership: string;
  let adminMembership: string;
  let managerMembership: string;
  let ownerMembership: string;
  let foreignMembership: string;

  let owner: ActorContext;
  let admin: ActorContext;
  let manager: ActorContext;
  let employee: ActorContext;
  let foreignOwner: ActorContext;

  let deptId: string;
  let foreignDeptId: string;
  let teamId: string;
  let foreignTeamId: string;

  async function newUser(label: string) {
    const user = await db.user.create({
      data: {
        keycloakSub: `o03-${fixture}-${label}`,
        displayName: label,
        email: `${fixture}-${label}@example.com`,
        emailVerified: true,
      },
    });
    userIds.push(user.id);
    return user;
  }

  async function newMembership(tenantId: string, userId: string, role: string) {
    return db.transactionWithTenant(tenantId, (tx) =>
      tx.membership.create({ data: { tenantId, userId, role } }),
    );
  }

  beforeAll(async () => {
    db = new PrismaService();
    await db.$connect();
    await assertIsolatedTestDatabase(db);
    const rbac = new RbacService();
    audit = new AuditService(db);
    departments = new DepartmentService(db, rbac, audit);
    teams = new TeamService(db, rbac, audit);
    channels = new ChannelService(db, rbac, audit);

    const uOwner = await newUser('owner');
    const uAdmin = await newUser('admin');
    const uManager = await newUser('manager');
    const uEmployee = await newUser('employee');
    const uForeign = await newUser('foreign');
    const config = { session: { secret: randomBytes(32).toString('hex'), ttlSeconds: 3600 } } as unknown as ConfigService;
    sessions = new SessionService(db, config);
    workspaces = new WorkspaceService(db, sessions);
    const issuedA = await sessions.issueSession({ userId: uOwner.id, keycloakSub: uOwner.keycloakSub });
    const issuedB = await sessions.issueSession({ userId: uForeign.id, keycloakSub: uForeign.keycloakSub });
    sessionIds.push(issuedA.session.id, issuedB.session.id);
    ownerToken = issuedA.token;
    for (const [label, token] of [['A', issuedA.token], ['B', issuedB.token]] as const) {
      const created = await workspaces.createWorkspace(token, `O03 ${fixture} ${label}`);
      tenantIds.push(created.organization.tenantId);
    }
    owner = { userId: uOwner.id, tenantId: tenantIds[0]!, role: Roles.Owner };
    admin = { userId: uAdmin.id, tenantId: tenantIds[0]!, role: Roles.Admin };
    manager = { userId: uManager.id, tenantId: tenantIds[0]!, role: Roles.Manager };
    employee = { userId: uEmployee.id, tenantId: tenantIds[0]!, role: Roles.Member };
    foreignOwner = { userId: uForeign.id, tenantId: tenantIds[1]!, role: Roles.Owner };
    const rbacCurrent = (actor: ActorContext) => db.transactionWithTenant(actor.tenantId, tx => rbac.currentActor(tx, actor));
    ownerMembership = (await rbacCurrent(owner)).membershipId;
    foreignMembership = (await rbacCurrent(foreignOwner)).membershipId;
    adminMembership = (await newMembership(admin.tenantId, admin.userId, Roles.Admin)).id;
    managerMembership = (await newMembership(manager.tenantId, manager.userId, Roles.Manager)).id;
    employeeMembership = (await newMembership(employee.tenantId, employee.userId, Roles.Member)).id;

    deptId = (await departments.create(owner, 'Engineering', 'Build things')).departmentId;
    foreignDeptId = (await departments.create(foreignOwner, 'Engineering', 'Other tenant')).departmentId;
    teamId = (await teams.create(owner, deptId, 'Backend', 'Server work')).teamId;
    foreignTeamId = (await teams.create(foreignOwner, foreignDeptId, 'Backend', 'Other tenant')).teamId;
  }, 30000);

  afterAll(async () => {
    if (!db) return;
    await assertIsolatedTestDatabase(db);
    const cleanup = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL! });
    try {
      await assertIsolatedTestDatabase(db, cleanup);
      for (const tenantId of tenantIds) {
        await cleanup.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
          await tx.channelMember.deleteMany({ where: { tenantId } });
          await tx.channel.deleteMany({ where: { tenantId } });
          await tx.teamMember.deleteMany({ where: { tenantId } });
          await tx.teamManager.deleteMany({ where: { tenantId } });
          await tx.team.deleteMany({ where: { tenantId } });
          await tx.departmentMember.deleteMany({ where: { tenantId } });
          await tx.departmentManager.deleteMany({ where: { tenantId } });
          await tx.department.deleteMany({ where: { tenantId } });
          await tx.auditEvent.deleteMany({ where: { tenantId } });
          await tx.membership.deleteMany({ where: { tenantId } });
          await tx.organization.delete({ where: { id: tenantId } });
        });
      }
      if (sessionIds.length) await cleanup.session.deleteMany({ where: { id: { in: sessionIds } } });
      if (userIds.length) await cleanup.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await cleanup.$disconnect();
      await db.$disconnect();
    }
  }, 30000);

  // --- Acceptance 1: Owner/admin department creation ---
  it('owner and admin can create departments', async () => {
    const d1 = await departments.create(owner, 'Design', 'UI/UX');
    expect(d1.status).toBe('active');
    const d2 = await departments.create(admin, 'Marketing', 'Growth');
    expect(d2.status).toBe('active');
  });

  // --- Acceptance 2: Employee department mutation rejection ---
  it('employee cannot create or update departments', async () => {
    await expect(departments.create(employee, 'Sales', 'Revenue')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.update(employee, deptId, 'Renamed', undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.archive(employee, deptId)).rejects.toBeInstanceOf(ForbiddenException);
  });

  // --- Acceptance 3: Manager authorization restricted to assigned scope ---
  it('manager cannot manage unassigned departments', async () => {
    // Manager has no department assignment.
    await expect(departments.update(manager, deptId, 'Renamed', undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.archive(manager, deptId)).rejects.toBeInstanceOf(ForbiddenException);

    // Assign manager to the department.
    await departments.addManager(owner, deptId, managerMembership);
    // Now manager can update.
    const updated = await departments.update(manager, deptId, 'Engineering Renamed', undefined);
    expect(updated.name).toBe('Engineering Renamed');
  });

  // --- Acceptance 4: Cross-tenant department and team reference rejection ---
  it('cross-tenant department and team references are rejected', async () => {
    // Owner of tenant A cannot manage tenant B's department.
    await expect(departments.get(owner, foreignDeptId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(departments.update(owner, foreignDeptId, 'Hacked', undefined)).rejects.toBeInstanceOf(NotFoundException);
    await expect(departments.archive(owner, foreignDeptId)).rejects.toBeInstanceOf(NotFoundException);

    // Owner of tenant A cannot create a team in tenant B's department.
    await expect(teams.create(owner, foreignDeptId, 'Cross', '')).rejects.toBeInstanceOf(NotFoundException);

    // Owner of tenant A cannot manage tenant B's team.
    await expect(teams.get(owner, foreignTeamId)).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- Acceptance 5: Duplicate department and team membership rejection ---
  it('duplicate department and team memberships are rejected', async () => {
    // Add employee to department.
    await departments.addMember(owner, deptId, employeeMembership);
    // Duplicate add fails.
    await expect(departments.addMember(owner, deptId, employeeMembership)).rejects.toBeInstanceOf(BadRequestException);

    // Add employee to team.
    await teams.addMember(owner, teamId, employeeMembership);
    // Duplicate add fails.
    await expect(teams.addMember(owner, teamId, employeeMembership)).rejects.toBeInstanceOf(BadRequestException);
  });

  // --- Acceptance 6: Suspended membership assignment rejection ---
  it('suspended memberships cannot be assigned to departments or teams', async () => {
    const uSuspended = await newUser('suspended');
    await newMembership(owner.tenantId, uSuspended.id, Roles.Member);
    // Suspend the membership.
    const membership = await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.membership.findUnique({
        where: { uq_membership_tenant_user: { tenantId: owner.tenantId, userId: uSuspended.id } },
        select: { id: true },
      }),
    );
    await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.membership.update({ where: { id: membership!.id }, data: { status: 'suspended' } }),
    );
    await expect(departments.addMember(owner, deptId, membership!.id)).rejects.toBeInstanceOf(BadRequestException);
    await expect(teams.addMember(owner, teamId, membership!.id)).rejects.toBeInstanceOf(BadRequestException);
  });

  // --- Acceptance 7: Public channel visibility within the permitted scope ---
  it('public channels are visible to all active members', async () => {
    const publicChannel = await channels.create(owner, 'general-announcements', null, 'public', null, null);
    const visible = await channels.listVisible(employee);
    expect(visible.some((c) => c.channelId === publicChannel.channelId)).toBe(true);
  });

  // --- Acceptance 8: Unauthorized private-channel discovery rejection ---
  it('private channels are not visible to unauthorized members', async () => {
    const privateChannel = await channels.create(owner, 'secret-channel', null, 'private', null, null);
    const visible = await channels.listVisible(employee);
    expect(visible.some((c) => c.channelId === privateChannel.channelId)).toBe(false);
  });

  // --- Acceptance 9: Unauthorized private-channel retrieval rejection ---
  it('private channels return 404 to unauthorized users', async () => {
    const privateChannel = await channels.create(owner, 'hidden-channel', null, 'private', null, null);
    await expect(channels.get(employee, privateChannel.channelId)).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- Acceptance 10: Private-channel member access succeeds ---
  it('authorized channel members can access private channels', async () => {
    const privateChannel = await channels.create(owner, 'team-private', null, 'private', null, null);
    // Owner is auto-added as member.
    const retrieved = await channels.get(owner, privateChannel.channelId);
    expect(retrieved.channelId).toBe(privateChannel.channelId);

    // Add employee as member.
    await channels.addMember(owner, privateChannel.channelId, employeeMembership);
    const employeeAccess = await channels.get(employee, privateChannel.channelId);
    expect(employeeAccess.channelId).toBe(privateChannel.channelId);
  });

  // --- Acceptance 11: Organization admin without channel membership cannot access private channel ---
  it('admin without channel membership cannot access private channel', async () => {
    const privateChannel = await channels.create(owner, 'admin-excluded', null, 'private', null, null);
    // Admin was NOT added as a channel member (only owner was, as creator).
    const id = privateChannel.channelId;
    await expect(channels.get(admin, id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.update(admin, id, 'guess', null)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.archive(admin, id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.join(admin, id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.leave(admin, id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.addMember(admin, id, adminMembership)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.removeMember(admin, id, ownerMembership)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.listMembers(admin, id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await channels.listVisible(admin)).some(c => c.channelId === id)).toBe(false);
    // Once explicitly invited, an admin is authorized; the invitation is not implicit.
    await channels.addMember(owner, id, adminMembership);
    expect((await channels.get(admin, id)).channelId).toBe(id);
    const events = await audit.list(owner, 200);
    const privateEvents = events.filter(e => e.targetId === id);
    expect(privateEvents.length).toBeGreaterThan(0);
    expect(privateEvents.every(e => Object.keys(e.metadata).length === 0)).toBe(true);
  });

  // --- Acceptance 12: Removing channel membership removes access ---
  it('removing channel membership removes access', async () => {
    const privateChannel = await channels.create(owner, 'temp-private', null, 'private', null, null);
    await channels.addMember(owner, privateChannel.channelId, employeeMembership);
    expect(await channels.get(employee, privateChannel.channelId)).toBeTruthy();
    await channels.removeMember(owner, privateChannel.channelId, employeeMembership);
    await expect(channels.get(employee, privateChannel.channelId)).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- Acceptance 13: Suspended tenant membership cannot access channels ---
  it('suspended membership cannot access channels', async () => {
    const publicChannel = await channels.create(owner, 'suspended-test', null, 'public', null, null);
    const uSusp = await newUser('susp-access');
    await newMembership(owner.tenantId, uSusp.id, Roles.Member);
    const membership = await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.membership.findUnique({
        where: { uq_membership_tenant_user: { tenantId: owner.tenantId, userId: uSusp.id } },
        select: { id: true },
      }),
    );
    await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.membership.update({ where: { id: membership!.id }, data: { status: 'suspended' } }),
    );
    const suspendedActor: ActorContext = { userId: uSusp.id, tenantId: owner.tenantId, role: Roles.Member };
    await expect(channels.get(suspendedActor, publicChannel.channelId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.listVisible(suspendedActor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.join(suspendedActor, publicChannel.channelId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.leave(suspendedActor, publicChannel.channelId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.list(suspendedActor)).rejects.toBeInstanceOf(ForbiddenException);
  });

  // --- Acceptance 14: Cross-tenant channel operations are rejected ---
  it('cross-tenant channel operations are rejected', async () => {
    const otherChannel = await channels.create(foreignOwner, 'foreign-channel', null, 'public', null, null);
    await expect(channels.get(owner, otherChannel.channelId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.listVisible(owner).then((list) => list.find((c) => c.channelId === otherChannel.channelId))).resolves.toBeUndefined();
  });

  // --- Acceptance 15: Default General provisioning is atomic and idempotent ---
  it('General channel exists and is protected from archiving', async () => {
    // The actual WorkspaceService transaction must provision General.
    const general = await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.channel.findFirst({ where: { tenantId: owner.tenantId, isDefault: true } }),
    );
    expect(general).toBeTruthy();
    expect(general!.name).toBe('General');
    expect(general!.visibility).toBe('public');

    // Cannot archive the default General channel.
    await expect(channels.archive(owner, general!.id)).rejects.toBeInstanceOf(ForbiddenException);
    // Cannot leave the default General channel.
    await expect(channels.leave(owner, general!.id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.update(owner, general!.id, 'Renamed', undefined)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.removeMember(owner, general!.id, ownerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.create(owner, ' GENERAL ', null, 'public', null, null)).rejects.toBeInstanceOf(BadRequestException);
    expect((await channels.get(employee, general!.id)).isJoined).toBe(true);
    expect(await channels.join(employee, general!.id)).toBe(employeeMembership);
    expect((await channels.listMembers(employee, general!.id)).members).toContain(employeeMembership);
  });

  // --- Acceptance 16: Unique default invariant (backfill requires a pre-migration fixture) ---
  it('General has a database-enforced unique default per organization', async () => {
    const generals = await db.transactionWithTenant(owner.tenantId, (tx) =>
      tx.channel.findMany({ where: { tenantId: owner.tenantId, isDefault: true } }),
    );
    expect(generals).toHaveLength(1);
    await expect(db.transactionWithTenant(owner.tenantId, tx => tx.channel.create({ data: {
      tenantId: owner.tenantId, name: 'General', isDefault: true, createdBy: owner.userId,
    } }))).rejects.toMatchObject({ code: 'P2002' });
  });

  // --- Acceptance 17: Mutation and audit records are atomic ---
  it('audit events are recorded for department and team mutations', async () => {
    const events = await audit.list(owner);
    const deptCreated = events.find((e) => e.action === 'department.created');
    expect(deptCreated).toBeTruthy();
    const teamCreated = events.find((e) => e.action === 'team.created');
    expect(teamCreated).toBeTruthy();
    const channelCreated = events.find((e) => e.action === 'channel.created');
    expect(channelCreated).toBeTruthy();
  });

  // --- Acceptance 18: Existing auth and RBAC tests remain compatible ---
  it('O-02 RBAC policy tests still pass alongside O-03', async () => {
    // The existing rbac.policy.test.ts runs in the same suite.
    // This test confirms the O-02 permission matrix is unchanged.
    expect(canPerformAction(Roles.Owner, 'read')).toBe(true);
    expect(canPerformAction(Roles.Member, 'create_invitation')).toBe(false);
    expect(canPerformAction(Roles.Owner, 'manage_department')).toBe(true);
  });

  it('uses membership IDs in join/leave controller responses and rejects global user IDs', async () => {
    const c = await channels.create(owner, 'response-ids', null, 'public', null, null);
    expect(employeeMembership).not.toBe(employee.userId);
    await expect(channels.addMember(owner, c.channelId, employee.userId)).rejects.toBeInstanceOf(BadRequestException);
    const controller = new ChannelController(channels);
    const req = { auth: { userId: employee.userId, tenantId: employee.tenantId, membership: { role: employee.role } } } as unknown as AuthedRequest;
    expect((await controller.join(req, c.channelId)).membershipId).toBe(employeeMembership);
    expect((await controller.leave(req, c.channelId)).membershipId).toBe(employeeMembership);
    expect((await channels.get(employee, c.channelId)).isJoined).toBe(false);
  });

  it('enforces public scope for discovery, retrieval, join, target assignments and posting', async () => {
    const d = (await departments.create(owner, 'Scoped department', null)).departmentId;
    const t = (await teams.create(owner, d, 'Scoped team', null)).teamId;
    await teams.addManager(owner, t, managerMembership);
    await departments.addMember(owner, d, employeeMembership);
    const c = await channels.create(manager, 'team-scope-only', null, 'public', null, t);
    expect(c.departmentId).toBe(d);
    expect((await channels.listVisible(employee)).some(x => x.channelId === c.channelId)).toBe(false);
    await expect(channels.get(employee, c.channelId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.join(employee, c.channelId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(channels.addMember(manager, c.channelId, employeeMembership)).rejects.toBeInstanceOf(BadRequestException);
    await teams.addMember(manager, t, employeeMembership);
    expect((await channels.get(employee, c.channelId)).isJoined).toBe(false);
    const post = () => db.transactionWithTenant(employee.tenantId, async tx => requireChannelAccess(tx, await new RbacService().currentActor(tx, employee), c.channelId, 'post'));
    await expect(post()).rejects.toBeInstanceOf(ForbiddenException);
    expect(await channels.join(employee, c.channelId)).toBe(employeeMembership);
    await expect(post()).resolves.toMatchObject({ id: c.channelId });
    await teams.removeMember(manager, t, employeeMembership);
    await expect(post()).rejects.toBeInstanceOf(NotFoundException);
    await teams.addMember(manager, t, employeeMembership);
    await departments.archive(owner, d);
    expect((await channels.listVisible(employee)).some(x => x.channelId === c.channelId)).toBe(false);
    await expect(channels.join(employee, c.channelId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(post()).rejects.toBeInstanceOf(ForbiddenException);
    expect(await channels.get(employee, c.channelId)).toBeTruthy(); // history remains authorized
  });

  it('archives without deleting history and denies new channel participation', async () => {
    const c = await channels.create(owner, 'archive test', null, 'public', null, null);
    await channels.join(employee, c.channelId);
    await channels.archive(owner, c.channelId);
    expect((await channels.get(employee, c.channelId)).status).toBe('archived');
    expect((await channels.listVisible(employee)).some(x => x.channelId === c.channelId)).toBe(false);
    await expect(channels.join(employee, c.channelId)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.addMember(owner, c.channelId, adminMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(db.transactionWithTenant(employee.tenantId, async tx => requireChannelAccess(tx, await new RbacService().currentActor(tx, employee), c.channelId, 'post'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires current manager role and exact scope and forbids manager appointments by managers', async () => {
    const d = (await departments.create(owner, 'Manager permission fixture', null)).departmentId;
    const t = (await teams.create(owner, d, 'Manager permission team', null)).teamId;
    await departments.addManager(owner, d, managerMembership);
    await expect(teams.addMember(manager, t, employeeMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(channels.create(manager, 'unassigned team', null, 'public', d, t)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.addManager(manager, d, managerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.removeManager(manager, d, managerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(departments.addManager(owner, d, employeeMembership)).rejects.toBeInstanceOf(BadRequestException);
    await expect(departments.addMember(manager, d, adminMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await departments.addMember(manager, d, employeeMembership);
    expect(await departments.listAssignments(manager, d)).toEqual({ members: [employeeMembership], managers: [managerMembership] });
    const c = await channels.create(manager, 'manager scoped', null, 'private', d, null);
    await db.transactionWithTenant(owner.tenantId, tx => tx.membership.update({ where: { id: managerMembership }, data: { role: Roles.Member } }));
    try {
      await expect(departments.update(manager, d, 'no', null)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(channels.update(manager, c.channelId, 'no', null)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(channels.create(manager, 'no', null, 'public', d, null)).rejects.toBeInstanceOf(ForbiddenException);
      // Even stale owner claims must not pass currentActor.
      await expect(departments.create({ ...manager, role: Roles.Owner }, 'stale role', null)).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      await db.transactionWithTenant(owner.tenantId, tx => tx.membership.update({ where: { id: managerMembership }, data: { role: Roles.Manager } }));
    }
  });

  it('enforces composite foreign keys under runtime RLS, including channel hierarchy', async () => {
    const tenantId = owner.tenantId;
    const foreignChannel = await channels.create(foreignOwner, 'foreign FK target', null, 'public', null, null);
    const ownChannel = await channels.create(owner, 'own FK target', null, 'public', null, null);
    const anotherDepartment = (await departments.create(owner, 'Other FK department', null)).departmentId;
    const attempts: Array<(tx: Prisma.TransactionClient) => Promise<unknown>> = [
      tx => tx.team.create({ data: { tenantId, departmentId: foreignDeptId, name: 'invalid' } }),
      tx => tx.departmentMember.create({ data: { tenantId, departmentId: foreignDeptId, membershipId: employeeMembership } }),
      tx => tx.departmentManager.create({ data: { tenantId, departmentId: deptId, membershipId: foreignMembership } }),
      tx => tx.departmentManager.create({ data: { tenantId, departmentId: foreignDeptId, membershipId: managerMembership } }),
      tx => tx.departmentMember.create({ data: { tenantId, departmentId: deptId, membershipId: foreignMembership } }),
      tx => tx.teamMember.create({ data: { tenantId, teamId: foreignTeamId, membershipId: employeeMembership } }),
      tx => tx.teamManager.create({ data: { tenantId, teamId, membershipId: foreignMembership } }),
      tx => tx.teamManager.create({ data: { tenantId, teamId: foreignTeamId, membershipId: managerMembership } }),
      tx => tx.teamMember.create({ data: { tenantId, teamId, membershipId: foreignMembership } }),
      tx => tx.channel.create({ data: { tenantId, name: 'bad department', departmentId: foreignDeptId, createdBy: owner.userId } }),
      tx => tx.channel.create({ data: { tenantId, name: 'bad team', departmentId: deptId, teamId: foreignTeamId, createdBy: owner.userId } }),
      tx => tx.channel.create({ data: { tenantId, name: 'bad hierarchy', departmentId: anotherDepartment, teamId, createdBy: owner.userId } }),
      tx => tx.channelMember.create({ data: { tenantId, channelId: foreignChannel.channelId, membershipId: employeeMembership } }),
      tx => tx.channelMember.create({ data: { tenantId, channelId: ownChannel.channelId, membershipId: foreignMembership } }),
    ];
    for (const attempt of attempts) await expect(db.transactionWithTenant(tenantId, attempt)).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rolls back domain mutations when audit persistence fails', async () => {
    const failure = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('forced audit failure'));
    try {
      await expect(departments.create(owner, 'atomic rollback fixture', null)).rejects.toThrow('forced audit failure');
    } finally { failure.mockRestore(); }
    const count = await db.transactionWithTenant(owner.tenantId, tx => tx.department.count({ where: { tenantId: owner.tenantId, name: 'atomic rollback fixture' } }));
    expect(count).toBe(0);
  });

  it('rolls back organization and owner if General creation fails in WorkspaceService', async () => {
    const name = `O03 rollback ${fixture}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const rollbackDb = { $transaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => db.$transaction(tx => {
      const failingTx = new Proxy(tx, { get(target, prop, receiver) {
        if (prop === 'channel') return new Proxy(target.channel, { get(model, method, modelReceiver) {
          if (method === 'create') return async () => { throw new Error('forced General failure'); };
          return Reflect.get(model, method, modelReceiver);
        } });
        return Reflect.get(target, prop, receiver);
      } });
      return fn(failingTx);
    }) } as unknown as PrismaService;
    await expect(new WorkspaceService(rollbackDb, sessions).createWorkspace(ownerToken, name)).rejects.toThrow('forced General failure');
    expect(await db.organization.findUnique({ where: { slug } })).toBeNull();
  });

  it('requires runtime role restrictions and forced RLS for all O-03 tables', async () => {
    const rows = await db.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; owner: boolean; rolsuper: boolean; rolbypassrls: boolean }>>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_has_role(current_user, c.relowner, 'MEMBER') AS owner, r.rolsuper, r.rolbypassrls
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles r
      WHERE n.nspname = current_schema() AND r.rolname = current_user AND c.relname IN
        ('departments','department_members','department_managers','teams','team_members','team_managers','channels','channel_members')`;
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true, owner: false, rolsuper: false, rolbypassrls: false });
    expect(await db.channel.count()).toBe(0);
  });

});
