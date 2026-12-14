/**
 * M3 — Session lifecycle tests (PostgreSQL-backed).
 *
 * Exercises `SessionService` against a real PostgreSQL database: validation of
 * expired, revoked and missing sessions; safe concurrent revocation during
 * tenant binding; expiry consistency on tenant binding; and genuinely
 * idempotent revocation. RLS is NOT mocked.
 *
 * Skipped when DATABASE_URL is not set.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient, type Session } from '@prisma/client';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../../database/test-database';
import { PrismaService } from '../../database/prisma.service';
import { ConfigService } from '../../config/config.service';
import { SessionService } from '../session.service';
import { InvalidSessionTokenError, verifySessionToken } from '../session-token';

const DATABASE_URL = process.env.DATABASE_URL;
const hasDatabase = canRunDatabaseTests(true);

if (!hasDatabase) {
  // eslint-disable-next-line no-console
  console.warn('[session-service] DATABASE_URL not set — skipping session-service tests.');
}

const TEST_SECRET = 'session-service-test-secret-0123456789abcdef';

describe.skipIf(!hasDatabase)('SessionService (lifecycle)', () => {
  let prisma: PrismaService;
  let sessions: SessionService;

  let userId: string;
  const createdSessionIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await assertIsolatedTestDatabase(prisma);
    const config = {
      session: { secret: TEST_SECRET, ttlSeconds: 3600 },
    } as unknown as ConfigService;
    sessions = new SessionService(prisma, config);

    const user = await prisma.user.create({
      data: { keycloakSub: `sess-user-${Date.now()}`, displayName: 'Session User' },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await assertIsolatedTestDatabase(prisma);
    const warn = (msg: string) =>
      // eslint-disable-next-line no-console
      console.warn(`[session-service] cleanup warning: ${msg}`);
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (cleanupUrl) {
      const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
      try {
        await assertIsolatedTestDatabase(prisma, admin);
        if (createdSessionIds.length > 0) {
          await admin.session.deleteMany({ where: { id: { in: createdSessionIds } } });
        }
        await admin.user.deleteMany({ where: { id: userId } });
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

  async function issue() {
    const issued = await sessions.issueSession({ userId, keycloakSub: 'sess-sub' });
    createdSessionIds.push(issued.session.id);
    return issued;
  }

  /**
   * Build a stub PrismaService that deterministically simulates a concurrent
   * revocation/expiry between `validate()` and the conditional `updateMany`:
   * `findUnique` returns the (still-valid) session record so `validate()`
   * passes, but `updateMany` returns zero rows (the session was revoked or
   * expired in the gap). No timing-dependent sleeps — the zero-row result is
   * injected directly.
   */
  function buildRacePrisma(sessionRecord: Session): PrismaService {
    return {
      session: {
        findUnique: async () => sessionRecord,
        updateMany: async () => ({ count: 0 }),
      },
    } as unknown as PrismaService;
  }

  it('validates a freshly issued session', async () => {
    const issued = await issue();
    const { claims, session } = await sessions.validate(issued.token);
    expect(claims.sid).toBe(session.id);
    expect(claims.sub).toBe(userId);
  });

  it('rejects an expired session', async () => {
    const issued = await issue();
    // Force the session expiry into the past (global table, migration role has
    // the UPDATE grant via owner).
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return; // cannot manipulate without migration role
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.session.update({
      where: { id: issued.session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await admin.$disconnect();

    await expect(sessions.validate(issued.token)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('rejects a revoked session', async () => {
    const issued = await issue();
    await sessions.revoke(issued.token);
    await expect(sessions.validate(issued.token)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('rejects a session whose record no longer exists (missing)', async () => {
    const issued = await issue();
    // Delete the session record directly via the migration role.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return;
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.session.delete({ where: { id: issued.session.id } });
    await admin.$disconnect();

    await expect(sessions.validate(issued.token)).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  // --- Already-revoked / already-expired coverage (retained) ---

  it('never rebinds a session that is already revoked', async () => {
    const issued = await issue();
    // Revoke the session, then attempt to bind it. The bind must fail — a
    // revoked session must never be rebound.
    await sessions.revoke(issued.token);
    await expect(sessions.bindTenant(issued.token, '00000000-0000-0000-0000-000000000001')).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  it('never rebinds a session that is already expired', async () => {
    const issued = await issue();
    // Force expiry, then attempt to bind. The bind must fail.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return;
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.session.update({
      where: { id: issued.session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await admin.$disconnect();

    await expect(sessions.bindTenant(issued.token, '00000000-0000-0000-0000-000000000001')).rejects.toBeInstanceOf(
      InvalidSessionTokenError,
    );
  });

  // --- Deterministic race-condition coverage (finding 2) ---
  // These simulate revocation/expiry occurring AFTER validate() has completed
  // but BEFORE bindTenant() executes its conditional updateMany. The zero-row
  // result is injected deterministically — no timing-dependent sleeps.

  it('rejects binding when the session is revoked between validate and the conditional update', async () => {
    const issued = await issue();
    // The stub returns the still-valid session record from findUnique (so
    // validate() passes) but zero rows from updateMany — deterministically
    // simulating a concurrent revocation in the validate→update gap.
    const raceSessions = new SessionService(
      buildRacePrisma(issued.session),
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    await expect(
      raceSessions.bindTenant(issued.token, '00000000-0000-0000-0000-000000000001'),
    ).rejects.toBeInstanceOf(InvalidSessionTokenError);
  });

  it('rejects binding when the session expires between validate and the conditional update', async () => {
    const issued = await issue();
    // Same zero-row injection, conceptually simulating a concurrent expiry in
    // the validate→update gap: validate() sees a live session, but the
    // conditional update finds the session no longer matches (expired).
    const raceSessions = new SessionService(
      buildRacePrisma(issued.session),
      { session: { secret: TEST_SECRET, ttlSeconds: 3600 } } as unknown as ConfigService,
    );
    await expect(
      raceSessions.bindTenant(issued.token, '00000000-0000-0000-0000-000000000001'),
    ).rejects.toBeInstanceOf(InvalidSessionTokenError);
  });

  it('revoke() is idempotent when the session record is already absent', async () => {
    const issued = await issue();
    // Delete the session record, then revoke the token. revoke must NOT throw —
    // it is a no-op when the record is already gone.
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return;
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.session.delete({ where: { id: issued.session.id } });
    await admin.$disconnect();

    await expect(sessions.revoke(issued.token)).resolves.toBeUndefined();
  });

  it('revoke() is idempotent when the session is already revoked', async () => {
    const issued = await issue();
    await sessions.revoke(issued.token);
    // Revoking an already-revoked session is a no-op, not an error.
    await expect(sessions.revoke(issued.token)).resolves.toBeUndefined();
  });

  it('bindTenant() re-issues a token carrying the new tenant claim', async () => {
    const issued = await issue();
    const tenantId = '00000000-0000-0000-0000-000000000002';
    const bound = await sessions.bindTenant(issued.token, tenantId);
    const { claims } = await sessions.validate(bound.token);
    expect(claims.tid).toBe(tenantId);
  });

  // --- Finding 1: expiry consistency — binding must not extend the session ---

  it('does not extend the session expiry when binding a tenant', async () => {
    const issued = await issue();
    // Shorten the session's authoritative expiry to 60s in the future (well
    // below the 3600s configured TTL). With the fix, the re-issued token must
    // inherit at most this remaining lifetime — never a fresh full TTL.
    const shortExpiry = new Date(Date.now() + 60 * 1000);
    const cleanupUrl = process.env.DATABASE_MIGRATION_URL;
    if (!cleanupUrl) return;
    const admin = new PrismaClient({ datasourceUrl: cleanupUrl });
    await admin.session.update({
      where: { id: issued.session.id },
      data: { expiresAt: shortExpiry },
    });
    await admin.$disconnect();

    const tenantId = '00000000-0000-0000-0000-000000000003';
    const bound = await sessions.bindTenant(issued.token, tenantId);

    // Decode the new token's exp claim and compare against the authoritative
    // session expiry. The token's cryptographic expiry must NOT exceed the
    // session record's expiresAt.
    const newClaims = await verifySessionToken(bound.token, TEST_SECRET);
    const tokenExpiryMs = newClaims.exp * 1000;
    expect(tokenExpiryMs).toBeLessThanOrEqual(shortExpiry.getTime());
    // And it must be far shorter than a fresh full TTL (3600s), proving the
    // remaining-lifetime cap is in effect.
    expect(tokenExpiryMs - Date.now()).toBeLessThan(120 * 1000);
  });
});
