/**
 * M3 — AuthService tests (PostgreSQL-backed).
 *
 * Exercises the OIDC session flow (Flow 1) and the tenant switch flow (Flow 2)
 * against a real PostgreSQL database. The Keycloak token validator is replaced
 * with a controlled fake (the real JWKS validation is covered separately);
 * everything else — identity resolution, session issuance, membership
 * verification and tenant-state checks — runs against the real database and
 * RLS.
 *
 * Skipped when DATABASE_URL is not set.
 */
import { randomUUID } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../session.service';
import { IdentityService } from '../identity.service';
import { MembershipService } from '../membership.service';
import { AuthService } from '../auth.service';
import {
  InvalidTokenError,
  type KeycloakClaims,
  type TokenValidator,
} from '../token-validator';

const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = Boolean(DATABASE_URL);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn('[auth-service] DATABASE_URL not set — skipping auth-service tests.');
}

const TEST_SECRET = 'auth-service-test-secret-0123456789abcdef';
const TEST_RUN_ID = randomUUID();
const TEST_USER_SUB = `kc-sub-A-${TEST_RUN_ID}`;
const TEST_NEW_USER_SUB = `kc-sub-new-${TEST_RUN_ID}`;

/** Controlled fake token validator: maps known tokens to claims, else rejects. */
class FakeTokenValidator implements TokenValidator {
  private readonly claims = new Map<string, KeycloakClaims>([
    ['valid-oidc-token', {
      sub: TEST_USER_SUB,
      email: `alice-${TEST_RUN_ID}@example.com`,
      preferredUsername: 'alice',
      displayName: 'Alice',
    }],
    ['new-user-token', {
      sub: TEST_NEW_USER_SUB,
      email: null,
      preferredUsername: null,
      displayName: 'New User',
    }],
  ]);

  async validate(token: string): Promise<KeycloakClaims> {
    const found = this.claims.get(token);
    if (!found) throw new InvalidTokenError('invalid token');
    return found;
  }
}

describe.skipIf(!hasDatabase)('AuthService (session + tenant switch)', () => {
  let prisma: PrismaService | undefined;
  let auth: AuthService;

  let orgAId: string | undefined;
  let orgBId: string | undefined;
  let orgSuspendedId: string | undefined;
  let userAId: string | undefined;
  let membershipAId: string | undefined;
  let membershipSuspendedId: string | undefined;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();

    const config = {
      session: { secret: TEST_SECRET, ttlSeconds: 3600 },
    } as unknown as ConfigService;
    const sessions = new SessionService(prisma, config);
    const identity = new IdentityService(prisma);
    const memberships = new MembershipService(prisma);
    auth = new AuthService(new FakeTokenValidator(), identity, sessions, memberships, prisma);

    const orgA = await prisma.organization.create({
      data: { name: 'Tenant A (Auth)', slug: `auth-a-${TEST_RUN_ID}` },
    });
    orgAId = orgA.id;

    const orgB = await prisma.organization.create({
      data: { name: 'Tenant B (Auth)', slug: `auth-b-${TEST_RUN_ID}` },
    });
    orgBId = orgB.id;

    const orgSuspended = await prisma.organization.create({
      data: {
        name: 'Suspended Tenant',
        slug: `auth-susp-${TEST_RUN_ID}`,
        status: 'suspended',
      },
    });
    orgSuspendedId = orgSuspended.id;

    const userA = await prisma.user.create({
      data: {
        keycloakSub: TEST_USER_SUB,
        email: `alice-${TEST_RUN_ID}@example.com`,
        displayName: 'Alice',
      },
    });
    userAId = userA.id;

    const membershipA = await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.create({
        data: { tenantId: orgA.id, userId: userA.id, role: 'owner' },
      }),
    );
    membershipAId = membershipA.id;

    const suspendedMembership = await prisma.transactionWithTenant(orgSuspendedId, (tx) =>
      tx.membership.create({
        data: { tenantId: orgSuspended.id, userId: userA.id, role: 'member' },
      }),
    );
    membershipSuspendedId = suspendedMembership.id;
  });

  afterAll(async () => {
    if (!prisma) return;

    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[auth-service] cleanup warning: ${msg}`);

    // Memberships are tenant-owned with FORCE RLS: delete only this test's
    // records, using the corresponding tenant context.
    if (orgAId && membershipAId) {
      try {
        await prisma.transactionWithTenant(orgAId, (tx) =>
          tx.membership.deleteMany({ where: { id: membershipAId, tenantId: orgAId } }),
        );
      } catch (e) {
        warn(`could not delete tenant A membership: ${(e as Error).message}`);
      }
    }

    if (orgSuspendedId && membershipSuspendedId) {
      try {
        await prisma.transactionWithTenant(orgSuspendedId, (tx) =>
          tx.membership.deleteMany({
            where: { id: membershipSuspendedId, tenantId: orgSuspendedId },
          }),
        );
      } catch (e) {
        warn(`could not delete suspended-tenant membership: ${(e as Error).message}`);
      }
    }

    // Clean up only identities, sessions and organizations created by this run.
    // Never use an unfiltered deleteMany against shared development data.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        const testUsers = await admin.user.findMany({
          where: { keycloakSub: { in: [TEST_USER_SUB, TEST_NEW_USER_SUB] } },
          select: { id: true },
        });
        const testUserIds = testUsers.map((user) => user.id);

        if (testUserIds.length > 0) {
          await admin.session.deleteMany({
            where: { userId: { in: testUserIds } },
          });
          await admin.user.deleteMany({
            where: { id: { in: testUserIds } },
          });
        }

        const organizationIds = [orgAId, orgBId, orgSuspendedId].filter(
          (id): id is string => Boolean(id),
        );
        if (organizationIds.length > 0) {
          await admin.organization.deleteMany({
            where: { id: { in: organizationIds } },
          });
        }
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

  it('issues a session for a validated OIDC token and resolves the identity', async () => {
    const session = await auth.getSession('valid-oidc-token');
    expect(session.tokenType).toBe('Bearer');
    expect(session.identity.keycloakSub).toBe(TEST_USER_SUB);
    expect(session.identity.userId).toBe(userAId);
    expect(session.tenantSwitchRequired).toBe(true);
    expect(session.token).toBeTruthy();
  });

  it('creates the global identity on first login', async () => {
    const session = await auth.getSession('new-user-token');
    expect(session.identity.keycloakSub).toBe(TEST_NEW_USER_SUB);
    expect(session.identity.displayName).toBe('New User');
    // The new identity has no membership yet, so no tenant is selected.
    const { claims } = await new SessionService(
      prisma!,
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    ).validate(session.token);
    expect(claims.tid).toBeNull();
  });

  it('rejects an invalid OIDC token (401)', async () => {
    await expect(auth.getSession('not-a-real-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('switches to a tenant where the identity holds an active membership', async () => {
    const session = await auth.getSession('valid-oidc-token');
    const switched = await auth.switchTenant(session.token, orgAId!);
    expect(switched.tenantId).toBe(orgAId);
    expect(switched.token).toBeTruthy();

    // The re-issued token now carries the tenant claim.
    const sessions = new SessionService(
      prisma!,
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    const { claims } = await sessions.validate(switched.token);
    expect(claims.tid).toBe(orgAId);
  });

  it('denies switching to a tenant with no active membership (403)', async () => {
    const session = await auth.getSession('valid-oidc-token');
    await expect(auth.switchTenant(session.token, orgBId!)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies switching to a suspended tenant even with a membership (403)', async () => {
    const session = await auth.getSession('valid-oidc-token');
    await expect(auth.switchTenant(session.token, orgSuspendedId!)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects a switch with an invalid session token (401)', async () => {
    await expect(auth.switchTenant('garbage-session-token', orgAId!)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logout revokes the session so it can no longer be used', async () => {
    const session = await auth.getSession('valid-oidc-token');
    await auth.logout(session.token);

    const sessions = new SessionService(
      prisma!,
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    await expect(sessions.validate(session.token)).rejects.toThrow();
  });
});
