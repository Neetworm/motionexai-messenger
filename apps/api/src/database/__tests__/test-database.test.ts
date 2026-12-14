import { afterEach, describe, expect, it } from 'vitest';
import { assertIsolatedTestDatabase, canRunDatabaseTests } from '../test-database';

const db = 'motionexai_test_unique_20261206';
const original = {
  target: process.env.MOTIONEXAI_TEST_DATABASE,
  runtime: process.env.DATABASE_URL,
  migration: process.env.DATABASE_MIGRATION_URL,
};
afterEach(() => {
  for (const [key, value] of Object.entries({ MOTIONEXAI_TEST_DATABASE: original.target, DATABASE_URL: original.runtime, DATABASE_MIGRATION_URL: original.migration })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function configure(runtimeDb = db, migrationDb = db) {
  process.env.MOTIONEXAI_TEST_DATABASE = runtimeDb;
  process.env.DATABASE_URL = `postgresql://motionexai_app:unit@localhost:5432/${runtimeDb}`;
  process.env.DATABASE_MIGRATION_URL = `postgresql://motionexai_migrator:unit@localhost:5432/${migrationDb}`;
}

const identity = (databaseName: string, roleName: string, options: Partial<{ isSuperuser: boolean; bypassesRls: boolean; canCreateRole: boolean; canCreateDatabase: boolean }> = {}) => ({
  databaseName, roleName, isSuperuser: false, bypassesRls: false, canCreateRole: false, canCreateDatabase: false, ...options,
});
const client = (row: ReturnType<typeof identity>) => ({ $queryRawUnsafe: async () => [row] });

describe('isolated database integration preflight', () => {
  it('permits an explicitly named alternative disposable DB and verifies both live identities', async () => {
    configure();
    expect(canRunDatabaseTests(true)).toBe(true);
    await expect(assertIsolatedTestDatabase(
      client(identity(db, 'motionexai_app')) as never,
      client(identity(db, 'motionexai_migrator')) as never,
    )).resolves.toBeUndefined();
  });

  it.each(['motionexai', 'motionexai_demo_o04', 'production', 'motionexai_o04a'])('fails closed for non-disposable target %s', async target => {
    configure(target, target);
    expect(canRunDatabaseTests(true)).toBe(false);
    await expect(assertIsolatedTestDatabase(client(identity(target, 'motionexai_app')) as never)).rejects.toThrow(/explicit opt-in/);
  });

  it('rejects mismatched connected database identities before fixtures can run', async () => {
    configure();
    await expect(assertIsolatedTestDatabase(
      client(identity('motionexai', 'motionexai_app')) as never,
      client(identity(db, 'motionexai_migrator')) as never,
    )).rejects.toThrow(/Connected PostgreSQL database/);
    await expect(assertIsolatedTestDatabase(
      client(identity(db, 'motionexai_app')) as never,
      client(identity('motionexai_demo_o04', 'motionexai_migrator')) as never,
    )).rejects.toThrow(/Connected PostgreSQL database/);
  });

  it.each([
    identity(db, 'motionexai_app', { isSuperuser: true }),
    identity(db, 'motionexai_app', { bypassesRls: true }),
    identity(db, 'motionexai_app', { canCreateRole: true }),
    identity(db, 'motionexai_app', { canCreateDatabase: true }),
    identity(db, 'wrong_runtime_role'),
  ])('rejects runtime roles with excessive or unexpected privileges', async runtime => {
    configure();
    await expect(assertIsolatedTestDatabase(
      client(runtime) as never,
      client(identity(db, 'motionexai_migrator')) as never,
    )).rejects.toThrow(/restricted motionexai_app/);
  });

  it('requires matching runtime and migration URL targets, host and expected role names', () => {
    configure(db, 'motionexai_test_another_database');
    expect(canRunDatabaseTests(true)).toBe(false);
    configure();
    process.env.DATABASE_MIGRATION_URL = `postgresql://motionexai_migrator:unit@otherhost:5432/${db}`;
    expect(canRunDatabaseTests(true)).toBe(false);
    process.env.DATABASE_MIGRATION_URL = `postgresql://root:unit@localhost:5432/${db}`;
    expect(canRunDatabaseTests(true)).toBe(false);
    process.env.DATABASE_URL = `postgresql://motionexai_app:unit@localhost:5432/${db}_%E0%A4`;
    expect(canRunDatabaseTests(true)).toBe(false);
  });
});
