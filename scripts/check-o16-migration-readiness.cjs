'use strict';
const { PrismaClient } = require('../apps/api/node_modules/@prisma/client');
const expectedMigrations = [
  '20261204201424_init_tenant_foundation',
  '20261205010000_add_auth_sessions',
  '20261205020000_add_membership_user_scoped_select',
  '20261206010000_add_rbac_invitations_audit',
  '20261207010000_add_departments_teams_channels',
  '20261208010000_add_durable_messaging',
  '20261209010000_add_secure_files',
  '20261209020000_add_global_search_indexes',
  '20261210010000_add_meetings',
  '20261211010000_add_announcements',
  '20261211020000_add_work_tasks',
  '20261212010000_add_notifications',
  '20261212020000_add_conditional_access',
  '20261213010000_expand_enterprise_notifications',
  '20261214010000_add_collaborative_spreadsheets',
  '20261218010000_add_spreadsheet_change_notifications',
];
const fail = message => { console.error(`FAIL: O-16 schema preflight: ${message}`); process.exitCode = 1; };
function parsed(value) { try { const url = new URL(value); if (!['postgres:', 'postgresql:'].includes(url.protocol)) return null; return url; } catch { return null; } }
const decoded = value => { try { return decodeURIComponent(value); } catch { return null; } };
function local(url) { return ['localhost', '127.0.0.1', '::1'].includes(url.hostname.toLowerCase()); }
function port(url) { return url.port || '5432'; }
function identity(sqlClient) {
  return sqlClient.$queryRawUnsafe(`SELECT current_database() AS "databaseName", current_user AS "roleName", r.rolsuper AS "isSuperuser", r.rolbypassrls AS "bypassesRls", r.rolcreaterole AS "canCreateRole", r.rolcreatedb AS "canCreateDatabase" FROM pg_roles r WHERE r.rolname=current_user`);
}
(async () => {
  const runtimeUrl = parsed(process.env.O16_PREFLIGHT_RUNTIME_DATABASE_URL);
  const migrationUrl = parsed(process.env.O16_PREFLIGHT_MIGRATION_DATABASE_URL);
  const expectedDatabase = process.env.O16_PREFLIGHT_EXPECTED_DATABASE;
  if (!runtimeUrl || !migrationUrl || !expectedDatabase) return fail('required connection configuration is missing or malformed');
  const runtimeDatabase = decoded(runtimeUrl.pathname.replace(/^\/+/, ''));
  const migrationDatabase = decoded(migrationUrl.pathname.replace(/^\/+/, ''));
  if (!local(runtimeUrl) || !local(migrationUrl) || runtimeUrl.protocol !== migrationUrl.protocol || runtimeUrl.hostname.toLowerCase() !== migrationUrl.hostname.toLowerCase() || port(runtimeUrl) !== port(migrationUrl)) return fail('runtime and migration connections must target the same local PostgreSQL server');
  if (runtimeDatabase !== expectedDatabase || migrationDatabase !== expectedDatabase || decoded(runtimeUrl.username) !== 'motionexai_app' || decoded(migrationUrl.username) !== 'motionexai_migrator') return fail('configured database or authorized role identity does not match the expected demonstration target');

  const runtime = new PrismaClient({ datasourceUrl: runtimeUrl.toString() });
  const migrator = new PrismaClient({ datasourceUrl: migrationUrl.toString() });
  try {
    await Promise.all([runtime.$connect(), migrator.$connect()]);
    const [runtimeRows, migrationRows] = await Promise.all([identity(runtime), identity(migrator)]);
    if (runtimeRows.length !== 1 || migrationRows.length !== 1) return fail('could not verify actual PostgreSQL connection identities');
    const r = runtimeRows[0], m = migrationRows[0];
    if (r.databaseName !== expectedDatabase || m.databaseName !== expectedDatabase || r.roleName !== 'motionexai_app' || m.roleName !== 'motionexai_migrator') return fail('connected database or role differs from configured identity');
    if (r.isSuperuser || r.bypassesRls || r.canCreateRole || r.canCreateDatabase || m.isSuperuser || m.bypassesRls) return fail('connected role privileges violate the restricted runtime/migrator policy');
    const rows = await migrator.$queryRawUnsafe(`SELECT migration_name AS "migrationName", finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM public._prisma_migrations ORDER BY migration_name`);
    if (rows.some(row => !row.finishedAt && !row.rolledBackAt)) return fail('the migration ledger contains an incomplete or failed migration');
    const active = rows.filter(row => row.finishedAt && !row.rolledBackAt).map(row => row.migrationName).sort();
    if (active.length !== expectedMigrations.length || active.some((name, index) => name !== expectedMigrations[index])) return fail('the applied migration inventory is incomplete or unexpected');
    console.log(`PASS: read-only O-16 schema preflight; database=${expectedDatabase}; runtime=motionexai_app; migrator=motionexai_migrator; migrations=${active.length}/16.`);
  } catch {
    fail('database identity or migration ledger could not be verified');
  } finally {
    await Promise.allSettled([runtime.$disconnect(), migrator.$disconnect()]);
  }
})();

