/**
 * M4 — Workspace provisioning service tests (PostgreSQL-backed).
 *
 * Exercises `WorkspaceService` against a real PostgreSQL database with RLS
 * active: workspace creation (atomic org + owner membership), slug collision
 * handling, atomic rollback on failure, cross-tenant workspace listing scoped
 * to the caller, and inactive-membership exclusion. The runtime role connects
 * and RLS governs every membership read/write.
 *
 * Skipped when DATABASE_URL is not set.
 */
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, type Prisma } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../session.service';
import { WorkspaceService } from '../workspace.service';

const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn('[workspace-service] DATABASE_URL not set — skipping workspace-service tests.');
}

const TEST_SECRET = 'workspace-service-test-secret-0123456789abcdef';

describe.skipIf(!hasDatabase)('WorkspaceService (M4 workspace provisioning)', () => {
  let prisma: PrismaService;
  let sessions: SessionService;
  let workspaces: WorkspaceService;

  let userAId: string;
  let userBId: string;
  let sessionAToken: string;
  let sessionBToken: string;

  // Track created global fixtures for scoped cleanup (never an unrestricted sweep).
  const createdSessionIds: string[] = [];
  const createdOrgIds: string[] = [];

  /** Issue a session for a user and record its id for scoped cleanup. */
  async function issueTrackedSession(userId: string, keycloakSub: string): Promise<string> {
    const issued = await sessions.issueSession({ userId, keycloakSub });
    createdSessionIds.push(issued.session.id);
    return issued.token;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);
    const config = {
      session: { secret: TEST_SECRET, ttlSeconds: 3600 },
    } as unknown as ConfigService;
    sessions = new SessionService(prisma, config);
    workspaces = new WorkspaceService(prisma, sessions);

    const userA = await prisma.user.create({
      data: { keycloakSub: `ws-user-a-${Date.now()}`, displayName: 'Workspace User A' },
    });
    const userB = await prisma.user.create({
      data: { keycloakSub: `ws-user-b-${Date.now()}`, displayName: 'Workspace User B' },
    });
    userAId = userA.id;
    userBId = userB.id;

    sessionAToken = await issueTrackedSession(userAId, 'ws-sub-a');
    sessionBToken = await issueTrackedSession(userBId, 'ws-sub-b');
  });

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[workspace-service] cleanup warning: ${msg}`);
    // Memberships are tenant-owned with FORCE RLS: delete via tenant context.
    for (const orgId of createdOrgIds) {
      try {
        await prisma.transactionWithTenant(orgId, (tx) =>
          tx.membership.deleteMany({ where: { tenantId: orgId } }),
        );
      } catch (e) {
        warn(`could not delete memberships for org ${orgId}: ${(e as Error).message}`);
      }
    }
    // Global fixtures (sessions, users, organizations) via the migration role.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        await assertIsolatedTestDatabase(prisma, admin);
        if (createdSessionIds.length > 0) {
          await admin.session.deleteMany({ where: { id: { in: createdSessionIds } } });
        }
        if (createdOrgIds.length > 0) {
          await admin.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
        }
        await admin.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
      } catch (e) {
        warn(`migration-role cleanup failed: ${(e as Error).message}`);
      } finally {
        await admin.$disconnect();
      }
    } else {
      warn('DATABASE_MIGRATION_URL not set — global fixtures were not cleaned up');
    }
    await prisma.$disconnect();
  });

  // 1. Authenticated user can create a workspace.
  it('allows an authenticated user to create a workspace', async () => {
    const created = await workspaces.createWorkspace(sessionAToken, 'Acme Corp');
    createdOrgIds.push(created.organization.tenantId);
    expect(created.organization.name).toBe('Acme Corp');
    expect(created.organization.slug).toBe('acme-corp');
    expect(created.organization.status).toBe('active');
  });

  // 2. Creator receives active owner membership.
  it('grants the creator an active owner membership', async () => {
    const created = await workspaces.createWorkspace(sessionAToken, 'Owner Workspace');
    createdOrgIds.push(created.organization.tenantId);
    expect(created.membership.userId).toBe(userAId);
    expect(created.membership.tenantId).toBe(created.organization.tenantId);
    expect(created.membership.role).toBe('owner');
    expect(created.membership.status).toBe('active');

    // Verify the membership actually exists in the database under tenant context.
    const verified = await prisma.transactionWithTenant(
      created.organization.tenantId,
      (tx) =>
        tx.membership.findFirst({
          where: { tenantId: created.organization.tenantId, userId: userAId },
        }),
    );
    expect(verified).not.toBeNull();
    expect(verified?.role).toBe('owner');
    expect(verified?.status).toBe('active');
  });

  // 4. Duplicate workspace slugs are handled safely.
  it('handles duplicate workspace slugs safely with a suffixed slug', async () => {
    const first = await workspaces.createWorkspace(sessionAToken, 'Duplicate Name');
    createdOrgIds.push(first.organization.tenantId);
    const second = await workspaces.createWorkspace(sessionAToken, 'Duplicate Name');
    createdOrgIds.push(second.organization.tenantId);

    expect(first.organization.slug).toBe('duplicate-name');
    // The second workspace gets a collision-safe suffixed slug.
    expect(second.organization.slug).toBe('duplicate-name-2');
    expect(second.organization.slug).not.toBe(first.organization.slug);
    expect(second.organization.tenantId).not.toBe(first.organization.tenantId);
  });

  // 3. Organization and membership are rolled back together on failure.
  it('rolls back the organization when membership creation fails', async () => {
    // Build a stub PrismaService that runs the creation transaction against the
    // REAL database but forces the membership INSERT to throw. Because the org
    // insert and the membership insert share one interactive transaction, the
    // throw must roll back the org insert too — no half-created workspace.
    const rollbackPrisma = {
      session: prisma.session,
      transactionWithUser: prisma.transactionWithUser.bind(prisma),
      $transaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        prisma.$transaction(async (tx) => {
          const forcedTx = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === 'membership') {
                return new Proxy(target.membership, {
                  get(mTarget, mProp, mReceiver) {
                    if (mProp === 'create') {
                      return async () => {
                        throw new Error('forced membership insert failure');
                      };
                    }
                    return Reflect.get(mTarget, mProp, mReceiver);
                  },
                });
              }
              return Reflect.get(target, prop, receiver);
            },
          }) as unknown as Prisma.TransactionClient;
          return fn(forcedTx);
        }),
    } as unknown as PrismaService;

    const failingService = new WorkspaceService(rollbackPrisma, sessions);
    const uniqueName = `Rollback ${Date.now()}`;

    await expect(
      failingService.createWorkspace(sessionAToken, uniqueName),
    ).rejects.toThrow('forced membership insert failure');

    // The organization must NOT exist — it was rolled back with the membership.
    const expectedSlug = uniqueName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const leftover = await prisma.organization.findUnique({
      where: { slug: expectedSlug },
    });
    expect(leftover).toBeNull();
  });

  // 5. Unauthenticated users cannot create workspaces.
  it('rejects workspace creation with an invalid session (401)', async () => {
    await expect(
      workspaces.createWorkspace('garbage-session-token', 'No Auth Workspace'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // Name validation.
  it('rejects an invalid (empty) workspace name (400)', async () => {
    await expect(
      workspaces.createWorkspace(sessionAToken, ''),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      workspaces.createWorkspace(sessionAToken, '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      workspaces.createWorkspace(sessionAToken, '!!!'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // 6. User can list their own active workspaces.
  it('lists the caller own active workspaces', async () => {
    const wsA = await workspaces.createWorkspace(sessionAToken, `List A ${Date.now()}`);
    createdOrgIds.push(wsA.organization.tenantId);
    const list = await workspaces.listWorkspaces(sessionAToken);
    const found = list.find((w) => w.tenantId === wsA.organization.tenantId);
    expect(found).toBeDefined();
    expect(found?.name).toBe(wsA.organization.name);
    expect(found?.role).toBe('owner');
    expect(found?.status).toBe('active');
  });

  // 7. User cannot list another user workspaces.
  it('does not list another user workspaces', async () => {
    const wsB = await workspaces.createWorkspace(sessionBToken, `List B ${Date.now()}`);
    createdOrgIds.push(wsB.organization.tenantId);

    // User A lists; must NOT see user B workspace.
    const listA = await workspaces.listWorkspaces(sessionAToken);
    expect(listA.find((w) => w.tenantId === wsB.organization.tenantId)).toBeUndefined();

    // User B lists; must NOT see user A workspace (created in earlier tests).
    const listB = await workspaces.listWorkspaces(sessionBToken);
    for (const orgId of createdOrgIds) {
      // user B only owns wsB; any other org must be invisible.
      if (orgId === wsB.organization.tenantId) continue;
      expect(listB.find((w) => w.tenantId === orgId)).toBeUndefined();
    }
  });

  // 9. Inactive membership cannot authorize access (listing excludes it).
  it('excludes inactive memberships from the workspace listing', async () => {
    const ws = await workspaces.createWorkspace(sessionAToken, `Inactive ${Date.now()}`);
    createdOrgIds.push(ws.organization.tenantId);

    // Confirm it appears while active.
    const before = await workspaces.listWorkspaces(sessionAToken);
    expect(before.find((w) => w.tenantId === ws.organization.tenantId)).toBeDefined();

    // Deactivate the membership under tenant context (runtime role has UPDATE,
    // but RLS FORCE scopes the update to the tenant).
    await prisma.transactionWithTenant(ws.organization.tenantId, (tx) =>
      tx.membership.updateMany({
        where: { tenantId: ws.organization.tenantId, userId: userAId },
        data: { status: 'inactive' },
      }),
    );

    // Now it must NOT appear in the listing.
    const after = await workspaces.listWorkspaces(sessionAToken);
    expect(after.find((w) => w.tenantId === ws.organization.tenantId)).toBeUndefined();

    // Restore active for cleanup.
    await prisma.transactionWithTenant(ws.organization.tenantId, (tx) =>
      tx.membership.updateMany({
        where: { tenantId: ws.organization.tenantId, userId: userAId },
        data: { status: 'active' },
      }),
    );
  });

  // listWorkspaces rejects an invalid session.
  it('rejects listing with an invalid session (401)', async () => {
    await expect(
      workspaces.listWorkspaces('garbage-session-token'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
