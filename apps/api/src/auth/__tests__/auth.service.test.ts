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
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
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
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn('[auth-service] DATABASE_URL not set — skipping auth-service tests.');
}

const fixtureId = randomUUID();
const subjectA = `auth-test-${fixtureId}-A`;
const subjectNew = `auth-test-${fixtureId}-new`;

const TEST_SECRET = 'auth-service-test-secret-0123456789abcdef';

/** Controlled fake token validator: maps known tokens to claims, else rejects. */
class FakeTokenValidator implements TokenValidator {
  private readonly claims = new Map<string, KeycloakClaims>([
    ['valid-oidc-token', {
      sub: subjectA,
      email: 'alice@example.com',
      emailVerified: true,
      preferredUsername: 'alice',
      displayName: 'Alice',
    }],
    ['new-user-token', {
      sub: subjectNew,
      email: null,
      emailVerified: false,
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
  let prisma: PrismaService;
  let auth: AuthService;

  let orgAId: string;
  let orgBId: string;
  let orgSuspendedId: string;
  let userAId: string;
  const createdTenantIds: string[] = [];
  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);
    const config = {
      session: { secret: TEST_SECRET, ttlSeconds: 3600 },
    } as unknown as ConfigService;
    const sessions = new SessionService(prisma, config);
    const identity = new IdentityService(prisma);
    const memberships = new MembershipService(prisma);
    auth = new AuthService(new FakeTokenValidator(), identity, sessions, memberships, prisma);

    const orgA = await prisma.organization.create({
      data: { name: 'Tenant A (Auth)', slug: `auth-a-${fixtureId}` },
    });
    orgAId = orgA.id;
    createdTenantIds.push(orgAId);
    const orgB = await prisma.organization.create({
      data: { name: 'Tenant B (Auth)', slug: `auth-b-${fixtureId}` },
    });
    orgBId = orgB.id;
    createdTenantIds.push(orgBId);
    const orgSuspended = await prisma.organization.create({
      data: { name: 'Suspended Tenant', slug: `auth-susp-${fixtureId}`, status: 'suspended' },
    });
    orgSuspendedId = orgSuspended.id;
    createdTenantIds.push(orgSuspendedId);
    const userA = await prisma.user.create({
      data: { keycloakSub: subjectA, email: 'alice@example.com', displayName: 'Alice' },
    });
    userAId = userA.id;

    await prisma.transactionWithTenant(orgAId, (tx) =>
      tx.membership.create({ data: { tenantId: orgAId, userId: userAId, role: 'owner' } }),
    );
    await prisma.transactionWithTenant(orgSuspendedId, (tx) =>
      tx.membership.create({ data: { tenantId: orgSuspendedId, userId: userAId, role: 'member' } }),
    );
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    try {
      if (!cleanupUrl) {
        throw new Error('DATABASE_MIGRATION_URL required for scoped test cleanup');
      }
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        await assertIsolatedTestDatabase(prisma, admin);
        // Only this run's randomized, explicitly identified fixtures are eligible.
        // In particular, never call deleteMany with an undefined identifier.
        const users = await admin.user.findMany({
          where: { keycloakSub: { in: [subjectA, subjectNew] } },
          select: { id: true },
        });
        const userIds = users.map((user) => user.id);
        await admin.$transaction(async (tx) => {
          for (const tenantId of createdTenantIds) {
            await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
            if (userIds.length > 0) {
              await tx.membership.deleteMany({ where: { tenantId, userId: { in: userIds } } });
            }
          }
          if (userIds.length > 0) {
            await tx.session.deleteMany({ where: { userId: { in: userIds } } });
            await tx.user.deleteMany({ where: { id: { in: userIds } } });
          }
          if (createdTenantIds.length > 0) {
            await tx.organization.deleteMany({ where: { id: { in: createdTenantIds } } });
          }
        });
      } finally {
        await admin.$disconnect();
      }
    } finally {
      await prisma.$disconnect();
    }
  }, 30000);

  it('issues a session for a validated OIDC token and resolves the identity', async () => {
    const session = await auth.getSession('valid-oidc-token');
    expect(session.tokenType).toBe('Bearer');
    expect(session.identity.keycloakSub).toBe(subjectA);
    expect(session.identity.userId).toBe(userAId);
    expect(session.tenantSwitchRequired).toBe(true);
    expect(session.token).toBeTruthy();
  });

  it('creates the global identity on first login', async () => {
    const session = await auth.getSession('new-user-token');
    expect(session.identity.keycloakSub).toBe(subjectNew);
    expect(session.identity.displayName).toBe('New User');
    // The new identity has no membership yet, so no tenant is selected.
    const { claims } = await new SessionService(
      prisma,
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
    const switched = await auth.switchTenant(session.token, orgAId);
    expect(switched.tenantId).toBe(orgAId);
    expect(switched.token).toBeTruthy();
    // The re-issued token now carries the tenant claim.
    const sessions = new SessionService(
      prisma,
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    const { claims } = await sessions.validate(switched.token);
    expect(claims.tid).toBe(orgAId);
  });

  it('denies switching to a tenant with no active membership (403)', async () => {
    const session = await auth.getSession('valid-oidc-token');
    // user A has no membership in tenant B.
    await expect(auth.switchTenant(session.token, orgBId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('denies switching to a suspended tenant even with a membership (403)', async () => {
    const session = await auth.getSession('valid-oidc-token');
    // user A has an active membership in the suspended tenant, but the tenant
    // itself is not active, so access must fail closed.
    await expect(auth.switchTenant(session.token, orgSuspendedId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects a switch with an invalid session token (401)', async () => {
    await expect(auth.switchTenant('garbage-session-token', orgAId)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logout revokes the session so it can no longer be used', async () => {
    const session = await auth.getSession('valid-oidc-token');
    await auth.logout(session.token);
    const sessions = new SessionService(
      prisma,
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    await expect(sessions.validate(session.token)).rejects.toThrow();
  });
});
