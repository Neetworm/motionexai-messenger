/**
 * M3 — Identity service tests (PostgreSQL-backed).
 *
 * Exercises `IdentityService.resolveOrCreate` against a real PostgreSQL
 * database, including the concurrent-first-login race: two simultaneous
 * first-time logins for the same Keycloak subject must not surface a 500 from
 * the unique-constraint violation — one wins, the other re-fetches.
 *
 * Skipped when DATABASE_URL is not set.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { PrismaService } from '../../database/prisma.service';
import { IdentityService } from '../identity.service';
import type { KeycloakClaims } from '../token-validator';

const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn('[identity-service] DATABASE_URL not set — skipping identity-service tests.');
}

describe.skipIf(!hasDatabase)('IdentityService (resolveOrCreate)', () => {
  let prisma: PrismaService;
  let identity: IdentityService;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);
    identity = new IdentityService(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[identity-service] cleanup warning: ${msg}`);
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        await assertIsolatedTestDatabase(prisma, admin);
        if (createdUserIds.length > 0) {
          await admin.user.deleteMany({ where: { id: { in: createdUserIds } } });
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

  function claims(sub: string): KeycloakClaims {
    return { sub, email: null, emailVerified: false, preferredUsername: null, displayName: null };
  }

  it('creates the global identity on first login', async () => {
    const sub = `identity-new-${Date.now()}`;
    const { user } = await identity.resolveOrCreate(claims(sub));
    createdUserIds.push(user.id);
    expect(user.keycloakSub).toBe(sub);
  });

  it('returns the existing identity on a subsequent login', async () => {
    const sub = `identity-existing-${Date.now()}`;
    const first = await identity.resolveOrCreate(claims(sub));
    createdUserIds.push(first.user.id);
    const second = await identity.resolveOrCreate(claims(sub));
    expect(second.user.id).toBe(first.user.id);
  });

  it('refreshes verified email and clears stale verification on subsequent login', async () => {
    const sub = `identity-email-${Date.now()}`;
    const first = await identity.resolveOrCreate(claims(sub));
    createdUserIds.push(first.user.id);
    const verified = await identity.resolveOrCreate({ ...claims(sub), email: 'verified@example.com', emailVerified: true });
    expect(verified.user.emailVerified).toBe(true);
    const changed = await identity.resolveOrCreate({ ...claims(sub), email: 'changed@example.com', emailVerified: false });
    expect(changed.user.email).toBe('changed@example.com');
    expect(changed.user.emailVerified).toBe(false);
  });

  it('handles simultaneous first-time logins for the same subject without a 500', async () => {
    // Two concurrent first-time logins for the SAME Keycloak subject. Both
    // miss the initial lookup and both attempt to create the row. One create
    // wins; the other hits the unique constraint (P2002) and must re-fetch
    // the existing row — NOT surface an error.
    const sub = `identity-race-${Date.now()}`;
    const [a, b] = await Promise.all([
      identity.resolveOrCreate(claims(sub)),
      identity.resolveOrCreate(claims(sub)),
    ]);

    // Both resolve to the SAME user (no duplicate, no 500).
    expect(a.user.id).toBe(b.user.id);
    expect(a.user.keycloakSub).toBe(sub);
    expect(b.user.keycloakSub).toBe(sub);
    createdUserIds.push(a.user.id);

    // A third login returns the same row again.
    const third = await identity.resolveOrCreate(claims(sub));
    expect(third.user.id).toBe(a.user.id);
  });
});
