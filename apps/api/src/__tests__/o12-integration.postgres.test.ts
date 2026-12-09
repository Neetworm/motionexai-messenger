import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../database/test-database';
import { RbacService, type ActorContext } from '../auth/rbac.service';
import { AuditService } from '../auth/audit.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { runAnnouncementAcceptance } from '../announcements/__tests__/database.acceptance';
import { TasksService } from '../tasks/tasks.service';
import { runTaskAcceptance } from '../tasks/__tests__/database.acceptance';

const enabled = process.env.O12_RUN_DB === '1' && canRunDatabaseTests(true);
describe.skipIf(!enabled)('O-12 announcement and task PostgreSQL acceptance', () => {
  let db: PrismaService;
  let migrator: PrismaClient;
  let announcements: AnnouncementsService;
  let tasks: TasksService;
  let safe = false;
  const tenants: string[] = [];
  const users: string[] = [];
  let owner!: ActorContext; let admin!: ActorContext; let manager!: ActorContext;
  let member!: ActorContext; let other!: ActorContext; let foreign!: ActorContext;
  let ownerId = ''; let memberId = ''; let otherId = ''; let foreignMembershipId = '';
  let departmentId = ''; let teamId = ''; let foreignDepartmentId = '';

  async function organization(label: string) {
    const row = await db.organization.create({ data: { name: `${label} ${randomUUID()}`, slug: `${label}-${randomUUID()}` } });
    tenants.push(row.id);
    return row.id;
  }
  async function person(tenantId: string, role: ActorContext['role'], label: string) {
    const user = await db.user.create({ data: { keycloakSub: `o12-${randomUUID()}`, displayName: label } });
    users.push(user.id);
    const membership = await db.transactionWithTenant(tenantId, tx => tx.membership.create({ data: { tenantId, userId: user.id, role } }));
    return { actor: { tenantId, userId: user.id, role }, membershipId: membership.id };
  }
  beforeAll(async () => {
    db = new PrismaService({ datasourceUrl: process.env.DATABASE_URL! });
    migrator = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL! });
    await Promise.all([db.$connect(), migrator.$connect()]);
    await assertIsolatedTestDatabase(db, migrator);
    safe = true;
    announcements = new AnnouncementsService(db, new RbacService(), new AuditService(db));
    tasks = new TasksService(db, new RbacService(), new AuditService(db));

    const tenantId = await organization('O12');
    const foreignTenantId = await organization('O12-foreign');
    const o = await person(tenantId, 'owner', 'O12 owner'); owner = o.actor; ownerId = o.membershipId;
    admin = (await person(tenantId, 'admin', 'O12 admin')).actor;
    const m = await person(tenantId, 'manager', 'O12 manager'); manager = m.actor;
    const employee = await person(tenantId, 'member', 'O12 employee'); member = employee.actor; memberId = employee.membershipId;
    const otherPerson = await person(tenantId, 'member', 'O12 other employee'); other = otherPerson.actor; otherId = otherPerson.membershipId;
    const f = await person(foreignTenantId, 'owner', 'O12 foreign owner'); foreign = f.actor; foreignMembershipId = f.membershipId;
    await db.transactionWithTenant(tenantId, async tx => {
      const department = await tx.department.create({ data: { tenantId, name: `O12 Department ${randomUUID()}` } });
      departmentId = department.id;
      const team = await tx.team.create({ data: { tenantId, departmentId, name: `O12 Team ${randomUUID()}` } });
      teamId = team.id;
      await tx.departmentMember.createMany({ data: [m.membershipId, employee.membershipId].map(membershipId => ({ tenantId, departmentId, membershipId })) });
      await tx.teamMember.create({ data: { tenantId, teamId, membershipId: employee.membershipId } });
      await tx.departmentManager.create({ data: { tenantId, departmentId, membershipId: m.membershipId } });
    });
    await db.transactionWithTenant(foreignTenantId, async tx => {
      const department = await tx.department.create({ data: { tenantId: foreignTenantId, name: `O12 Foreign Department ${randomUUID()}` } });
      foreignDepartmentId = department.id;
    });
  }, 60000);

  afterAll(async () => {
    try {
      if (safe) {
        await assertIsolatedTestDatabase(db, migrator);
        for (const tenantId of tenants) await migrator.$transaction(async tx => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
          await tx.workTaskHistory.deleteMany({ where: { tenantId } });
          await tx.workTask.deleteMany({ where: { tenantId } });
          await tx.announcementRecipient.deleteMany({ where: { tenantId } });
          await tx.announcementTarget.deleteMany({ where: { tenantId } });
          await tx.announcement.deleteMany({ where: { tenantId } });
          await tx.auditEvent.deleteMany({ where: { tenantId } });
          await tx.teamMember.deleteMany({ where: { tenantId } });
          await tx.teamManager.deleteMany({ where: { tenantId } });
          await tx.departmentMember.deleteMany({ where: { tenantId } });
          await tx.departmentManager.deleteMany({ where: { tenantId } });
          await tx.team.deleteMany({ where: { tenantId } });
          await tx.department.deleteMany({ where: { tenantId } });
          await tx.membership.deleteMany({ where: { tenantId } });
          await tx.organization.delete({ where: { id: tenantId } });
        });
        if (users.length) await migrator.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally { await db?.$disconnect(); await migrator?.$disconnect(); }
  }, 60000);

  it('runs announcement authorization, snapshots, publication, acknowledgement and pagination acceptance', async () => {
    await runAnnouncementAcceptance(announcements, {
      owner, manager, member, other, foreign, memberId, otherId, departmentId, teamId, foreignDepartmentId,
      verifyIsolation: () => assertIsolatedTestDatabase(db, migrator),
      suspendMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.membership.update({ where: { id: memberId, tenantId: member.tenantId }, data: { status: 'suspended' } })); },
      reactivateMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.membership.update({ where: { id: memberId, tenantId: member.tenantId }, data: { status: 'active' } })); },
      removeDepartmentMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.departmentMember.deleteMany({ where: { tenantId: member.tenantId, departmentId, membershipId: memberId } })); },
      restoreDepartmentMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.departmentMember.create({ data: { tenantId: member.tenantId, departmentId, membershipId: memberId } })); },
      notificationCountForAnnouncement: async announcementId => db.transactionWithTenant(owner.tenantId, tx => tx.notificationJob.count({ where: { tenantId: owner.tenantId, announcementId } })),
      cancellationAuditMetadata: async announcementId => db.transactionWithTenant(owner.tenantId, async tx => (await tx.auditEvent.findFirst({ where: { tenantId: owner.tenantId, targetId: announcementId, action: 'announcement.cancelled' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } }))?.metadata ?? null),
    });
  }, 60000);

  it('runs task lifecycle, assignment, scope and history acceptance', async () => {
    await runTaskAcceptance(tasks, {
      owner, admin, manager, member, other, foreign, ownerId, memberId, otherId, departmentId, teamId, foreignMembershipId,
      verifyIsolation: () => assertIsolatedTestDatabase(db, migrator),
      suspendMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.membership.update({ where: { id: memberId, tenantId: member.tenantId }, data: { status: 'suspended' } })); },
      reactivateMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.membership.update({ where: { id: memberId, tenantId: member.tenantId }, data: { status: 'active' } })); },
      removeDepartmentMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.departmentMember.deleteMany({ where: { tenantId: member.tenantId, departmentId, membershipId: memberId } })); },
      restoreDepartmentMember: async () => { await db.transactionWithTenant(member.tenantId, tx => tx.departmentMember.create({ data: { tenantId: member.tenantId, departmentId, membershipId: memberId } })); },
    });
  }, 60000);
});
