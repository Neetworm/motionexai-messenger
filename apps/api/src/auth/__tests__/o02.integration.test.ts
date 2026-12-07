/** O-02 regression tests against real PostgreSQL using the runtime role.
 * Run with DATABASE_URL and DATABASE_MIGRATION_URL loaded locally. Fixtures
 * use unique IDs; only those rows are removed by the cleanup connection.
 */
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ForbiddenException, ConflictException, UnauthorizedException, NotFoundException, BadRequestException } from '@nestjs/common';
import { Roles } from '@motionexai/contracts';
import { PrismaService } from '../../database/prisma.service';
import { RbacService, type ActorContext } from '../rbac.service';
import { MemberService } from '../member.service';
import { InvitationService } from '../invitation.service';
import { AuditService } from '../audit.service';

const hasDb = canRunDatabaseTests(true);
describe.skipIf(!hasDb)('O-02 PostgreSQL/RLS regression', () => {
  let db: PrismaService;
  let audit: AuditService;
  let members: MemberService;
  let invites: InvitationService;
  const fixture = randomUUID();
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  const sessionIds: string[] = [];
  let owner: ActorContext;
  let admin: ActorContext;
  let employee: ActorContext;
  let foreign: ActorContext;
  let employeeMembership: string;
  let ownerMembership: string;
  let foreignMembership: string;

  async function newUser(label: string) {
    const user = await db.user.create({ data: {
      keycloakSub: `o02-${fixture}-${label}`, displayName: label,
      email: `${fixture}-${label}@example.com`, emailVerified: true,
    } });
    userIds.push(user.id);
    return user;
  }

  beforeAll(async () => {
    db = new PrismaService();
    await db.$connect();
    await assertIsolatedTestDatabase(db);
    const rbac = new RbacService();
    audit = new AuditService(db);
    members = new MemberService(db, rbac, audit);
    invites = new InvitationService(db, rbac, audit);
    for (const label of ['A', 'B']) {
      const org = await db.organization.create({ data: { name: `O02 test ${label}`, slug: `o02-${fixture}-${label}` } });
      tenantIds.push(org.id);
    }
    const a = await newUser('owner');
    const b = await newUser('admin');
    const c = await newUser('employee');
    const f = await newUser('foreign');
    owner = { userId: a.id, tenantId: tenantIds[0], role: Roles.Owner };
    admin = { userId: b.id, tenantId: tenantIds[0], role: Roles.Admin };
    employee = { userId: c.id, tenantId: tenantIds[0], role: Roles.Member };
    foreign = { userId: f.id, tenantId: tenantIds[1], role: Roles.Owner };
    ownerMembership = (await db.transactionWithTenant(owner.tenantId, (tx) => tx.membership.create({ data: { tenantId: owner.tenantId, userId: owner.userId, role: owner.role } }))).id;
    await db.transactionWithTenant(admin.tenantId, (tx) => tx.membership.create({ data: { tenantId: admin.tenantId, userId: admin.userId, role: admin.role } }));
    employeeMembership = (await db.transactionWithTenant(employee.tenantId, (tx) => tx.membership.create({ data: { tenantId: employee.tenantId, userId: employee.userId, role: employee.role } }))).id;
    foreignMembership = (await db.transactionWithTenant(foreign.tenantId, (tx) => tx.membership.create({ data: { tenantId: foreign.tenantId, userId: foreign.userId, role: foreign.role } }))).id;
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
          await tx.auditEvent.deleteMany({ where: { tenantId } });
          await tx.invitation.deleteMany({ where: { tenantId } });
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

  it('scopes directory reads and denies foreign member mutations', async () => {
    const list = await members.listMembers(owner);
    expect(list.every((m) => m.tenantId === owner.tenantId)).toBe(true);
    expect(list.map((m) => m.membershipId)).not.toContain(foreignMembership);
    await expect(members.getMember(owner, foreignMembership)).rejects.toBeInstanceOf(NotFoundException);
    await expect(members.suspend(owner, foreignMembership)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('enforces role hierarchy and protects owner memberships', async () => {
    await expect(members.changeRole(admin, employeeMembership, Roles.Admin)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(members.changeRole(admin, ownerMembership, Roles.Member)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(members.suspend(owner, ownerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(members.suspend(employee, ownerMembership)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await members.changeRole(admin, employeeMembership, Roles.Manager)).role).toBe(Roles.Manager);
    expect((await members.changeRole(owner, employeeMembership, Roles.Member)).role).toBe(Roles.Member);
    await expect(invites.create(admin, 'new-admin@example.com', Roles.Admin)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(invites.create(employee, 'new-member@example.com', Roles.Member)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires matching verified email and consumes an invitation exactly once', async () => {
    const u = await newUser('accepted');
    const invite = await invites.create(owner, u.email!, Roles.Member);
    expect(await db.invitation.findUnique({ where: { id: invite.invitationId } })).toBeNull();
    await expect(invites.accept(u.id, u.email, false, invite.invitationToken)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(invites.accept(u.id, 'wrong@example.com', true, invite.invitationToken)).rejects.toBeInstanceOf(NotFoundException);
    const accepted = await invites.accept(u.id, u.email, true, invite.invitationToken);
    expect(accepted).toMatchObject({ tenantId: owner.tenantId, userId: u.id, role: Roles.Member, status: 'active' });
    await expect(invites.accept(u.id, u.email, true, invite.invitationToken)).rejects.toBeInstanceOf(NotFoundException);
    const events = await audit.list(owner);
    expect(events.some((e) => e.action === 'invitation.accepted' && e.targetId === invite.invitationId)).toBe(true);
  });

  it('rejects revoked and expired invitations', async () => {
    const u = await newUser('expired');
    const revoked = await invites.create(owner, u.email!, Roles.Member);
    await invites.revoke(owner, revoked.invitationId);
    await expect(invites.accept(u.id, u.email, true, revoked.invitationToken)).rejects.toBeInstanceOf(NotFoundException);
    const expired = await invites.create(owner, u.email!, Roles.Member);
    await db.transactionWithTenant(owner.tenantId, (tx) => tx.invitation.update({ where: { id: expired.invitationId }, data: { expiresAt: new Date(Date.now() - 60000) } }));
    await expect(invites.accept(u.id, u.email, true, expired.invitationToken)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cannot demote an owner or reactivate a suspended member through an invitation', async () => {
    const ownerUser = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    const ownerInvite = await invites.create(owner, ownerUser.email!, Roles.Member);
    await expect(invites.accept(owner.userId, ownerUser.email, true, ownerInvite.invitationToken)).rejects.toBeInstanceOf(ConflictException);
    expect((await members.getMember(owner, ownerMembership)).role).toBe(Roles.Owner);
    await members.suspend(owner, employeeMembership);
    try {
      const user = await db.user.findUniqueOrThrow({ where: { id: employee.userId } });
      const invite = await invites.create(owner, user.email!, Roles.Member);
      await expect(invites.accept(employee.userId, user.email, true, invite.invitationToken)).rejects.toBeInstanceOf(ConflictException);
      expect((await members.getMember(owner, employeeMembership)).status).toBe('suspended');
      await expect(members.changeRole(employee, employeeMembership, Roles.Manager)).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      await members.reactivate(owner, employeeMembership);
    }
  });

  it('enforces active/suspended/revoked transitions, ends bound sessions, and never reactivates revoked memberships', async () => {
    const u = await newUser('lifecycle');
    const membership = await db.transactionWithTenant(owner.tenantId, tx => tx.membership.create({ data: { tenantId: owner.tenantId, userId: u.id, role: Roles.Member } }));
    const newSession = async () => {
      const session = await db.session.create({ data: { userId: u.id, keycloakSub: u.keycloakSub, currentTenantId: owner.tenantId, expiresAt: new Date(Date.now() + 3600000) } });
      sessionIds.push(session.id);
      return session.id;
    };
    const firstSession = await newSession();
    expect(await members.suspend(owner, membership.id)).toMatchObject({ status: 'suspended' });
    expect((await db.session.findUniqueOrThrow({ where: { id: firstSession } })).revokedAt).not.toBeNull();
    await expect(members.suspend(owner, membership.id)).rejects.toBeInstanceOf(BadRequestException);
    expect(await members.reactivate(owner, membership.id)).toMatchObject({ status: 'active' });
    await expect(members.reactivate(owner, membership.id)).rejects.toBeInstanceOf(BadRequestException);
    const secondSession = await newSession();
    await members.suspend(owner, membership.id);
    expect(await members.revoke(owner, membership.id)).toMatchObject({ status: 'revoked' });
    expect((await db.session.findUniqueOrThrow({ where: { id: secondSession } })).revokedAt).not.toBeNull();
    await expect(members.reactivate(owner, membership.id)).rejects.toBeInstanceOf(BadRequestException);
    const auditCount = (await audit.list(owner, 200)).filter(event => event.action === 'member.revoked' && event.targetId === membership.id).length;
    await expect(members.revoke(owner, membership.id)).resolves.toMatchObject({ status: 'revoked' });
    expect((await audit.list(owner, 200)).filter(event => event.action === 'member.revoked' && event.targetId === membership.id)).toHaveLength(auditCount);
    const invitation = await invites.create(owner, u.email!, Roles.Member);
    await expect(invites.accept(u.id, u.email, true, invitation.invitationToken)).rejects.toBeInstanceOf(ConflictException);
    expect((await members.getMember(owner, membership.id)).status).toBe('revoked');
  });

  it('permits only one concurrent acceptance', async () => {
    const u = await newUser('concurrent');
    const invite = await invites.create(owner, u.email!, Roles.Member);
    const outcomes = await Promise.allSettled([
      invites.accept(u.id, u.email, true, invite.invitationToken),
      invites.accept(u.id, u.email, true, invite.invitationToken),
    ]);
    expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((x) => x.status === 'rejected')).toHaveLength(1);
    const count = await db.transactionWithTenant(owner.tenantId, (tx) => tx.membership.count({ where: { tenantId: owner.tenantId, userId: u.id } }));
    expect(count).toBe(1);
    const events = await audit.list(owner, 200);
    expect(events.filter((e) => e.action === 'invitation.accepted' && e.targetId === invite.invitationId)).toHaveLength(1);
  });

  it('rolls back membership and consumption if audit insertion fails', async () => {
    const u = await newUser('rollback');
    const invite = await invites.create(owner, u.email!, Roles.Member);
    const spy = vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('injected audit failure'));
    try {
      await expect(invites.accept(u.id, u.email, true, invite.invitationToken)).rejects.toThrow('injected audit failure');
    } finally { spy.mockRestore(); }
    const row = await db.transactionWithTenant(owner.tenantId, (tx) => tx.invitation.findUniqueOrThrow({ where: { id: invite.invitationId } }));
    expect(row.status).toBe('pending');
    const count = await db.transactionWithTenant(owner.tenantId, (tx) => tx.membership.count({ where: { userId: u.id, tenantId: owner.tenantId } }));
    expect(count).toBe(0);
    await expect(invites.accept(u.id, u.email, true, invite.invitationToken)).resolves.toMatchObject({ userId: u.id });
  });

  it('denies audit listing to employees and never returns another tenant’s events', async () => {
    await expect(audit.list(employee)).rejects.toBeInstanceOf(ForbiddenException);
    const rows = await audit.list(admin);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenantId === admin.tenantId && typeof r.createdAt === 'number')).toBe(true);
    expect(await audit.list(foreign)).toEqual([]);
  });
});
