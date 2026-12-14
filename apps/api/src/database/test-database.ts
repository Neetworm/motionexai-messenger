import { PrismaClient } from '@prisma/client';

/** Integration tests must explicitly opt into a disposable, purpose-named DB. */
export const ISOLATED_DATABASE_PREFIXES = ['motionexai_o04a_', 'motionexai_test_'] as const;
const FORBIDDEN_DATABASES = new Set(['motionexai', 'motionexai_demo_o04', 'motionexai_demo_o10', 'motionexai_demo_o12']);

type DatabaseIdentity = {
  databaseName: string;
  roleName: string;
  isSuperuser: boolean;
  bypassesRls: boolean;
  canCreateRole: boolean;
  canCreateDatabase: boolean;
};
export type DatabaseIdentityClient = Pick<PrismaClient, '$queryRawUnsafe'>;

function parsedUrl(key: 'DATABASE_URL' | 'DATABASE_MIGRATION_URL'): URL | null {
  const value = process.env[key];
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return null;
    return parsed;
  } catch { return null; }
}

function decode(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

function urlDatabase(url: URL): string | null { return decode(url.pathname.replace(/^\/+/, '')); }
function urlRole(url: URL): string | null { return decode(url.username); }

function isolatedName(name: string | undefined): name is string {
  return !!name && !FORBIDDEN_DATABASES.has(name)
    && ISOLATED_DATABASE_PREFIXES.some(prefix => name.startsWith(prefix) && name.length >= prefix.length + 8)
    && /^[a-z0-9_]{1,100}$/.test(name);
}

function sameServer(a: URL, b: URL): boolean {
  const port = (url: URL) => url.port || '5432';
  return a.hostname.toLowerCase() === b.hostname.toLowerCase()
    && port(a) === port(b)
    && a.protocol === b.protocol;
}

/** Synchronous suite gate; connected identity is checked by assertIsolatedTestDatabase. */
export function canRunDatabaseTests(requiresMigrationConnection = false): boolean {
  const target = process.env.MOTIONEXAI_TEST_DATABASE;
  const runtime = parsedUrl('DATABASE_URL');
  const migration = parsedUrl('DATABASE_MIGRATION_URL');
  if (!isolatedName(target) || !runtime || urlDatabase(runtime) !== target) return false;
  if (!requiresMigrationConnection) return true;
  return !!migration
    && urlDatabase(migration) === target
    && sameServer(runtime, migration)
    && urlRole(runtime) === 'motionexai_app'
    && urlRole(migration) === 'motionexai_migrator';
}

async function identity(client: DatabaseIdentityClient): Promise<DatabaseIdentity> {
  const rows = await client.$queryRawUnsafe<DatabaseIdentity[]>(`
    SELECT current_database() AS "databaseName", current_user AS "roleName",
      r.rolsuper AS "isSuperuser", r.rolbypassrls AS "bypassesRls",
      r.rolcreaterole AS "canCreateRole", r.rolcreatedb AS "canCreateDatabase"
    FROM pg_roles AS r WHERE r.rolname = current_user
  `);
  if (rows.length !== 1) throw new Error('Unable to verify PostgreSQL connection identity.');
  return rows[0];
}

/**
 * Verify the actual connected runtime and migration identities before fixture
 * creation or cleanup. When no migration client is provided, a short-lived
 * connection is opened using the configured migration URL and verified.
 */
export async function assertIsolatedTestDatabase(
  runtimeClient: DatabaseIdentityClient,
  migrationClient?: DatabaseIdentityClient,
): Promise<void> {
  if (!canRunDatabaseTests(true)) throw new Error('Database tests require explicit opt-in to a validated isolated database.');
  const expected = process.env.MOTIONEXAI_TEST_DATABASE!;
  let ownedMigration: PrismaClient | undefined;
  try {
    if (!migrationClient) {
      ownedMigration = new PrismaClient({ datasourceUrl: process.env.DATABASE_MIGRATION_URL! });
      await ownedMigration.$connect();
      migrationClient = ownedMigration;
    }
    const [runtime, migration] = await Promise.all([identity(runtimeClient), identity(migrationClient)]);
    if (runtime.databaseName !== expected || migration.databaseName !== expected) throw new Error('Connected PostgreSQL database does not match the isolated test target.');
    if (runtime.roleName !== 'motionexai_app' || runtime.isSuperuser || runtime.bypassesRls || runtime.canCreateRole || runtime.canCreateDatabase) {
      throw new Error('Runtime test connection does not satisfy the restricted motionexai_app role policy.');
    }
    if (migration.roleName !== 'motionexai_migrator' || migration.isSuperuser || migration.bypassesRls) {
      throw new Error('Migration test connection does not satisfy the expected motionexai_migrator role policy.');
    }
  } finally {
    if (ownedMigration) await ownedMigration.$disconnect();
  }
}
