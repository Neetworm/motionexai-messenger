/**
 * Database constants for the MotionexAI multi-tenant foundation (M2).
 *
 * Centralizing role names and the tenant-context GUC name keeps the Prisma
 * service, migration SQL and tests in agreement. Changing a value here must
 * be mirrored in infra/docker/postgres/init.sh and the migration SQL.
 */

/** PostgreSQL role that owns the schema and runs migrations (schema-migration-owner). */
export const MIGRATION_ROLE = 'motionexai_migrator';

/** PostgreSQL role the application connects with at request time (runtime-application). */
export const RUNTIME_ROLE = 'motionexai_app';

/**
 * Name of the PostgreSQL custom GUC (set_config setting) that carries the
 * active tenant id for the current transaction.
 *
 * Set with `set_config(name, value, true)` (the `true` makes it
 * transaction-scoped — equivalent to `SET LOCAL`), so it never leaks across
 * transactions or sessions. RLS policies read it with
 * `current_setting('app.tenant_id', true)`.
 */
export const TENANT_CONTEXT_SETTING = 'app.tenant_id';

/**
 * Name of the PostgreSQL custom GUC (set_config setting) that carries the
 * authenticated caller's user id for the current transaction.
 *
 * Used by the M4 user-scoped SELECT policy on `memberships` so a user can
 * enumerate their own memberships across all tenants (workspace switcher).
 * Set transaction-scoped with `set_config(name, value, true)` — never from
 * client input. RLS policies read it with `current_setting('app.user_id', true)`.
 */
export const USER_CONTEXT_SETTING = 'app.user_id';
