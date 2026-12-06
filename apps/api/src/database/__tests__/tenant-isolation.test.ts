import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../test-database';
import { PrismaService } from '../prisma.service';

/**
 * M2 — PostgreSQL-backed tenant isolation tests (ARCHITECTURE.md §D.10).
 *
 * These are REAL Row Level Security tests against a real PostgreSQL database.
 * They do NOT mock RLS. The runtime application role (motionexai_app) connects,
 * is non-superuser, has no BYPASSRLS, and does not own the tenant-owned
 * `memberships` table, so the isolation policy governs every row it can touch.
 *
 * The suite is skipped when DATABASE_URL is not set, so `pnpm test` stays green
 * on machines without a running database. Set DATABASE_URL to the RUNTIME
 * connection (motionexai_app) and run the migration first (see README / docs).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn(
    '[tenant-isolation] DATABASE_URL not set — skipping PostgreSQL RLS isolation tests. ' +
      'Set DATABASE_URL to the runtime role connection to run them.',
  );
}

describe.skipIf(!hasDatabase)('tenant isolation (PostgreSQL RLS)', () => {
  let prisma: PrismaService;

  // Fixture ids, captured after seeding so they can be cleaned up.
  let orgAId: string;
  let orgBId: string;
  let userAId: string;
  let userBId: string;
  let membershipAId: string;
  let membershipBId: string;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);

    // --- Seed global tables (no RLS) directly as the runtime role ---
    const orgA = await prisma.organization.create({
      data: { name: 'Tenant A (Isolation)', slug: `tenant-a-${Date.now()}` },
    });
    const orgB = await prisma.organization.create({
      data: { name: 'Tenant B (Isolation)', slug: `tenant-b-${Date.now()}` },
    });
    const userA = await prisma.user.create({
      data: { keycloakSub: `iso-a-${Date.now()}`, displayName: 'User A' },
    });
    const userB = await prisma.user.create({
      data: { keycloakSub: `iso-b-${Date.now()}`, displayName: 'User B' },
    });

    orgAId = orgA.id;
    orgBId = orgB.id;
    userAId = userA.id;
    userBId = userB.id;

    // --- Seed tenant-owned table via the tenant-scoped transaction ---
    // RLS WITH CHECK requires tenant_id to match the transaction context, so
    // memberships are inserted with the correct tenant context per row.
    const membershipA = await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.create({
        data: { tenantId: orgA.id, userId: userA.id, role: 'owner' },
      }),
    );
    const membershipB = await prisma.transactionWithTenant(orgBId, (tx) =>
      tx.membership.create({
        data: { tenantId: orgB.id, userId: userB.id, role: 'owner' },
      }),
    );

    membershipAId = membershipA.id;
    membershipBId = membershipB.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    // Memberships are tenant-owned and RLS-protected: delete them via the
    // runtime role using the tenant context (the only way RLS lets them go).
    // Cleanup failures are logged (not silently swallowed) so leftover
    // fixtures are visible; they must not fail the test run itself.
    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[tenant-isolation] cleanup warning: ${msg}`);
    try {
      await prisma.transactionWithTenant(orgAId, (tx) =>
        tx.membership.deleteMany({ where: { id: membershipAId } }),
      );
    } catch (e) {
      warn(`could not delete tenant A membership fixture: ${(e as Error).message}`);
    }
    try {
      await prisma.transactionWithTenant(orgBId, (tx) =>
        tx.membership.deleteMany({ where: { id: membershipBId } }),
      );
    } catch (e) {
      warn(`could not delete tenant B membership fixture: ${(e as Error).message}`);
    }
    // Global fixtures (users, organizations) have no DELETE grant for the
    // runtime role (lifecycle is platform-level). Clean them up via the
    // schema-migration-owner connection when available; otherwise best-effort.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      try {
        const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
        await admin.$connect();
        await assertIsolatedTestDatabase(prisma, admin);
        await admin.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
        await admin.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
        await admin.$disconnect();
      } catch (e) {
        warn(`could not clean up global fixtures via migration role: ${(e as Error).message}`);
      }
    } else {
      warn('DATABASE_MIGRATION_URL not set — global fixtures (users, organizations) were not cleaned up');
    }
    await prisma.$disconnect();
  });

  // --- Case 1: own-tenant read A ---
  it('1. reads only the active tenant rows (tenant A)', async () => {
    const rows = await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.findMany(),
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(membershipAId);
    expect(ids).not.toContain(membershipBId);
  });

  // --- Case 2: own-tenant read B ---
  it('2. reads only the active tenant rows (tenant B)', async () => {
    const rows = await prisma.transactionWithTenant(orgBId, (tx) =>
      tx.membership.findMany(),
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(membershipBId);
    expect(ids).not.toContain(membershipAId);
  });

  // --- Case 3: cross-tenant read rejected ---
  it('3. rejects reading a row from another tenant', async () => {
    // Context is tenant A; membershipB belongs to tenant B and must be invisible.
    const found = await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.findUnique({ where: { id: membershipBId } }),
    );
    expect(found).toBeNull();
  });

  // --- Case 4: cross-tenant update rejected ---
  it('4. rejects updating a row from another tenant and leaves it unchanged', async () => {
    // RLS filters the tenant-B row out of the update target, so no row matches
    // and Prisma raises P2025 (no record found).
    await expect(
      prisma.transactionWithTenant(orgAId, (tx) =>
        tx.membership.update({
          where: { id: membershipBId },
          data: { role: 'admin' },
        }),
      ),
    ).rejects.toThrow();

    // The rejected update must not have mutated tenant B's row: read it back
    // under tenant B context and confirm the original role is intact.
    const after = await prisma.transactionWithTenant(orgBId, (tx) =>
      tx.membership.findUnique({ where: { id: membershipBId } }),
    );
    expect(after).not.toBeNull();
    expect(after?.role).toBe('owner');
  });

  // --- Case 5: cross-tenant delete rejected ---
  it('5. rejects deleting a row from another tenant and leaves it in place', async () => {
    await expect(
      prisma.transactionWithTenant(orgAId, (tx) =>
        tx.membership.delete({ where: { id: membershipBId } }),
      ),
    ).rejects.toThrow();

    // The rejected delete must not have removed tenant B's row: read it back
    // under tenant B context and confirm it still exists.
    const after = await prisma.transactionWithTenant(orgBId, (tx) =>
      tx.membership.findUnique({ where: { id: membershipBId } }),
    );
    expect(after).not.toBeNull();
    expect(after?.id).toBe(membershipBId);
  });

  // --- Case 6: no tenant context returns nothing (fail-closed) ---
  it('6. returns nothing when no tenant context is set', async () => {
    const rows = await prisma.membership.findMany();
    expect(rows).toHaveLength(0);
  });

  // --- Case 7: no tenant context leaks between transactions ---
  it('7. does not leak tenant context across transactions', async () => {
    // Tenant A transaction sees only A.
    const aRows = await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.findMany(),
    );
    expect(aRows.map((r) => r.id)).toContain(membershipAId);

    // Tenant B transaction (same client/session) must NOT see A's context.
    const bRows = await prisma.transactionWithTenant(orgBId, (tx) =>
      tx.membership.findMany(),
    );
    expect(bRows.map((r) => r.id)).toContain(membershipBId);
    expect(bRows.map((r) => r.id)).not.toContain(membershipAId);

    // After both transactions, a context-less read still returns nothing —
    // proving set_config(..., true) was transaction-scoped, not session-scoped.
    const after = await prisma.membership.findMany();
    expect(after).toHaveLength(0);
  });

  // --- Case 8: the runtime role cannot bypass RLS ---
  it('8. runtime role cannot bypass RLS (non-owner, no BYPASSRLS)', async () => {
    // The runtime role must not be a superuser and must not have BYPASSRLS.
    const role = await prisma.$queryRawUnsafe<
      { rolsuper: boolean; rolbypassrls: boolean }[]
    >("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    expect(role).toHaveLength(1);
    expect(role[0].rolsuper).toBe(false);
    expect(role[0].rolbypassrls).toBe(false);

    // The runtime role must not own the tenant-owned table.
    const owner = await prisma.$queryRawUnsafe<{ relowner: string }[]>(
      "SELECT relowner::regrole::text AS relowner FROM pg_class WHERE relname = 'memberships'",
    );
    expect(owner).toHaveLength(1);
    expect(owner[0].relowner).not.toBe('motionexai_app');

    // A raw, context-less scan of the tenant-owned table returns zero rows,
    // proving RLS is active for this role and cannot be sidestepped.
    const count = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      'SELECT count(*)::bigint AS n FROM memberships',
    );
    expect(Number(count[0].n)).toBe(0);
  });
});
