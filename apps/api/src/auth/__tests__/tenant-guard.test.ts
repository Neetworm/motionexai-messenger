/**
 * M3 — Membership-based tenant guard tests (PostgreSQL-backed).
 *
 * These exercise the REAL `TenantGuard` against a real PostgreSQL database:
 * session validation, membership verification, tenant-context establishment,
 * cross-tenant access denial, tenant-status checks, error mapping and bearer
 * parsing. RLS is NOT mocked — the runtime role connects and the
 * `memberships` isolation policy governs every read.
 *
 * Skipped when DATABASE_URL is not set (see the M2 isolation tests).
 */
import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../session.service';
import { MembershipService } from '../membership.service';
import {
  TenantGuard,
  extractBearerToken,
  type AuthedRequest,
} from '../tenant-guard';
import type { Request } from 'express';

const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn(
    '[tenant-guard] DATABASE_URL not set — skipping tenant-guard tests.',
  );
}

const TEST_SECRET = 'tenant-guard-test-secret-0123456789abcdef';

/**
 * Build a fake ExecutionContext whose request is the provided mutable object
 * carrying the given bearer token. The guard attaches `req.auth` to it, which
 * the test can then inspect.
 */
function fakeContext(req: AuthedRequest, token: string | null): ExecutionContext {
  req.headers = token ? { authorization: `Bearer ${token}` } : {};
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

// ---------------------------------------------------------------------------
// Bearer parsing (finding 3) — pure unit tests, no database required.
// ---------------------------------------------------------------------------
describe('extractBearerToken', () => {
  function reqWith(header: string | undefined): Request {
    return { headers: header ? { authorization: header } : {} } as unknown as Request;
  }

  it('accepts a properly formed "Bearer <token>" header', () => {
    expect(extractBearerToken(reqWith('Bearer abc123'))).toBe('abc123');
  });

  it('accepts a case-insensitive "bearer" scheme', () => {
    expect(extractBearerToken(reqWith('bearer abc123'))).toBe('abc123');
    expect(extractBearerToken(reqWith('BEARER abc123'))).toBe('abc123');
  });

  it('rejects a missing Authorization header', () => {
    expect(extractBearerToken(reqWith(undefined))).toBeNull();
  });

  it('rejects a malformed scheme (e.g. Basic)', () => {
    expect(extractBearerToken(reqWith('Basic abc123'))).toBeNull();
    expect(extractBearerToken(reqWith('Token abc123'))).toBeNull();
  });

  it('rejects a bearer header with no token', () => {
    expect(extractBearerToken(reqWith('Bearer'))).toBeNull();
    expect(extractBearerToken(reqWith('Bearer '))).toBeNull();
  });

  it('rejects extra token segments (e.g. "Bearer a b")', () => {
    expect(extractBearerToken(reqWith('Bearer a b'))).toBeNull();
    expect(extractBearerToken(reqWith('Bearer a b c'))).toBeNull();
  });

  it('accepts repeated spaces between scheme and token (RFC 7235 1*SP)', () => {
    // One or more SP (U+0020) characters separate scheme from credentials.
    expect(extractBearerToken(reqWith('Bearer  abc123'))).toBe('abc123');
    expect(extractBearerToken(reqWith('Bearer    abc123'))).toBe('abc123');
  });

  it('strips leading and trailing whitespace before parsing', () => {
    expect(extractBearerToken(reqWith('  Bearer abc123'))).toBe('abc123');
    expect(extractBearerToken(reqWith('Bearer abc123  '))).toBe('abc123');
    expect(extractBearerToken(reqWith('   Bearer   abc123   '))).toBe('abc123');
  });

  it('rejects tab-separated values (tab is not a valid SP separator)', () => {
    // RFC 7235 specifies SP (U+0020) as the separator; HTAB is not valid.
    expect(extractBearerToken(reqWith('Bearer\tabc123'))).toBeNull();
    expect(extractBearerToken(reqWith('Bearer \t abc123'))).toBeNull();
  });

  it('rejects a token containing whitespace', () => {
    // The token must be a single non-whitespace run.
    expect(extractBearerToken(reqWith('Bearer abc 123'))).toBeNull();
    expect(extractBearerToken(reqWith('Bearer abc\t123'))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TenantGuard (membership-based tenant context) — PostgreSQL-backed.
// ---------------------------------------------------------------------------
describe.skipIf(!hasDatabase)('TenantGuard (membership-based tenant context)', () => {
  let prisma: PrismaService;
  let sessionService: SessionService;
  let guard: TenantGuard;

  let orgAId: string;
  let orgBId: string;
  let orgDeactivatedId: string;
  let userAId: string;
  let userBId: string;
  let membershipAId: string;
  let membershipBId: string;
  let membershipDeactivatedId: string;
  // Session records created by THIS test's fixtures. Cleanup deletes only these
  // (never an unrestricted `deleteMany({ where: {} })`), so unrelated sessions
  // in the database are never touched.
  const createdSessionIds: string[] = [];

  /** Issue a session and record its id for scoped cleanup. */
  async function issueTrackedSession(params: { userId: string; keycloakSub: string }) {
    const issued = await sessionService.issueSession(params);
    createdSessionIds.push(issued.session.id);
    return issued;
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);
    const config = {
      session: { secret: TEST_SECRET, ttlSeconds: 3600 },
    } as unknown as ConfigService;
    sessionService = new SessionService(prisma, config);
    const membershipService = new MembershipService(prisma);
    guard = new TenantGuard(sessionService, membershipService, prisma);

    const orgA = await prisma.organization.create({
      data: { name: 'Tenant A (Guard)', slug: `guard-a-${Date.now()}` },
    });
    const orgB = await prisma.organization.create({
      data: { name: 'Tenant B (Guard)', slug: `guard-b-${Date.now()}` },
    });
    // A tenant that starts active but is deactivated mid-test (finding 2).
    const orgDeactivated = await prisma.organization.create({
      data: { name: 'Tenant Deactivated (Guard)', slug: `guard-deact-${Date.now()}` },
    });
    const userA = await prisma.user.create({
      data: { keycloakSub: `guard-a-${Date.now()}`, displayName: 'User A' },
    });
    const userB = await prisma.user.create({
      data: { keycloakSub: `guard-b-${Date.now()}`, displayName: 'User B' },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
    orgDeactivatedId = orgDeactivated.id;
    userAId = userA.id;
    userBId = userB.id;

    membershipAId = (
      await prisma.transactionWithTenant(orgAId, (tx) =>
        tx.membership.create({ data: { tenantId: orgA.id, userId: userA.id, role: 'owner' } }),
      )
    ).id;
    membershipBId = (
      await prisma.transactionWithTenant(orgBId, (tx) =>
        tx.membership.create({ data: { tenantId: orgB.id, userId: userB.id, role: 'owner' } }),
      )
    ).id;
    membershipDeactivatedId = (
      await prisma.transactionWithTenant(orgDeactivatedId, (tx) =>
        tx.membership.create({ data: { tenantId: orgDeactivated.id, userId: userA.id, role: 'owner' } }),
      )
    ).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[tenant-guard] cleanup warning: ${msg}`);
    // Memberships are tenant-owned with FORCE RLS: delete them via the tenant
    // context (runtime role), the only way RLS lets them go.
    for (const [tenantId, membershipId] of [
      [orgAId, membershipAId],
      [orgBId, membershipBId],
      [orgDeactivatedId, membershipDeactivatedId],
    ] as const) {
      try {
        await prisma.transactionWithTenant(tenantId, (tx) =>
          tx.membership.deleteMany({ where: { id: membershipId } }),
        );
      } catch (e) {
        warn(`could not delete membership in ${tenantId}: ${(e as Error).message}`);
      }
    }
    // Global fixtures (sessions, users, organizations) have no DELETE grant for
    // the runtime role; clean them up via the schema-migration-owner. Delete
    // ONLY the session records this test created — never an unrestricted sweep.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        await assertIsolatedTestDatabase(prisma, admin);
        if (createdSessionIds.length > 0) {
          await admin.session.deleteMany({ where: { id: { in: createdSessionIds } } });
        }
        await admin.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
        await admin.organization.deleteMany({
          where: { id: { in: [orgAId, orgBId, orgDeactivatedId] } },
        });
      } catch (e) {
        warn(`migration-role cleanup failed: ${(e as Error).message}`);
      } finally {
        // Disconnect the migration-owner client even if cleanup errored.
        await admin.$disconnect();
      }
    } else {
      warn('DATABASE_MIGRATION_URL not set — global fixtures were not cleaned up');
    }
    await prisma.$disconnect();
  });

  it('establishes tenant context when the session holds an active membership', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    const bound = await sessionService.bindTenant(issued.token, orgAId);

    const req = {} as AuthedRequest;
    const ok = await guard.canActivate(fakeContext(req, bound.token));

    expect(ok).toBe(true);
    expect(req.auth?.tenantId).toBe(orgAId);
    expect(req.auth?.userId).toBe(userAId);
    expect(req.auth?.membership.role).toBe('owner');
  });

  it('rejects a session with no tenant selected (401)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, issued.token))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('denies cross-tenant access: user A bound to tenant B has no membership (403)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    const bound = await sessionService.bindTenant(issued.token, orgBId);
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, bound.token))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects an invalid session token (401)', async () => {
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, 'garbage-token'))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a session with no bearer token (401)', async () => {
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, null))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a revoked session (401)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    const bound = await sessionService.bindTenant(issued.token, orgAId);
    await sessionService.revoke(bound.token);
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, bound.token))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('denies access when the membership is no longer active (403)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    const bound = await sessionService.bindTenant(issued.token, orgAId);
    // Revoke user A's membership in tenant A.
    await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.update({ where: { id: membershipAId }, data: { status: 'revoked' } }),
    );
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, bound.token))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    // Restore for cleanup.
    await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.update({ where: { id: membershipAId }, data: { status: 'active' } }),
    );
  });

  // --- Finding 2: tenant status — verify org is active on every request ---

  it('denies access when the tenant is deactivated after the session was bound (403)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    // Bind to the tenant while it is still active.
    const bound = await sessionService.bindTenant(issued.token, orgDeactivatedId);

    // Deactivate the tenant AFTER the session is already bound. The runtime
    // role has no UPDATE grant on organizations, so use the migration-owner.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return;
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.organization.update({
      where: { id: orgDeactivatedId },
      data: { status: 'suspended' },
    });
    await admin.$disconnect();

    await expect(guard.canActivate(fakeContext({} as AuthedRequest, bound.token))).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Restore active status for cleanup (migration role).
    const restoreAdmin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await restoreAdmin.organization.update({
      where: { id: orgDeactivatedId },
      data: { status: 'active' },
    });
    await restoreAdmin.$disconnect();
  });

  it('denies access when the tenant does not exist (403)', async () => {
    const issued = await issueTrackedSession({ userId: userAId, keycloakSub: 'sub-a' });
    // Bind the session to a tenant UUID that has no corresponding organization
    // row and no membership. The guard must fail closed (403).
    const nonexistentTenant = '00000000-0000-0000-0000-00000000dead';
    const bound = await sessionService.bindTenant(issued.token, nonexistentTenant);

    await expect(guard.canActivate(fakeContext({} as AuthedRequest, bound.token))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  // --- Finding 3: error handling — only auth failures map to 401 ---

  it('maps an InvalidSessionTokenError to 401', async () => {
    // A garbage token produces an InvalidSessionTokenError from validate, which
    // the guard maps to 401 (not a 500).
    await expect(guard.canActivate(fakeContext({} as AuthedRequest, 'garbage-token'))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does NOT disguise an unexpected error as a 401', async () => {
    // Build a guard whose SessionService.validate throws a NON-authentication
    // error (simulating a database/infrastructure failure). The guard must
    // propagate that error, NOT wrap it in a 401 UnauthorizedException.
    const stubSessions = {
      validate: async () => {
        throw new Error('database connection lost');
      },
    } as unknown as SessionService;
    const membershipService = new MembershipService(prisma);
    const errorGuard = new TenantGuard(stubSessions, membershipService, prisma);

    const req = {} as AuthedRequest;
    await expect(errorGuard.canActivate(fakeContext(req, 'any-token'))).rejects.toThrow(
      'database connection lost',
    );
    await expect(errorGuard.canActivate(fakeContext(req, 'any-token'))).rejects.not.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
