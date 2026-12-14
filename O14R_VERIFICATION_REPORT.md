# O-14R Verification Report

> Historical snapshot as of 9 December 2026. Garvit subsequently approved and completed the controlled migration-14 promotion. Use [docs/FINAL_HANDOVER.md](docs/FINAL_HANDOVER.md) for the current local database and runtime state; the results below remain evidence from isolated verification.

Date: 2026-12-09
Baseline: local checkpoint `85609a7` (`checkpoint integrated O-14 notifications`)
Scope: O-14R runtime verification plus Technical Lead corrections R-088 and R-089. All fixture and migration writes described below were confined to guarded, isolated `motionexai_test_*` databases. The protected demonstration database and object storage were not changed; the running pilot was not restarted.

## Decision

**Local demonstration promotion: NO-GO pending Garvit's explicit migration-14 database-promotion approval.** The implementation and isolated verification gates passed. The protected demonstration database remains at migration 13. Its read-only readiness preflight correctly fails closed, so the O-14 launcher cannot start against that schema even when its approval switch is supplied. Do not run the migration or launcher against the demonstration target until Garvit approves that specific promotion.

R-059 remains unresolved: a previously issued LiveKit JWT could reconnect to a retired room. This verification makes no claim of immediate JWT invalidation or complete media security.

## Infrastructure and database identity

- Docker Desktop became available. Docker Engine server version `29.3.1` responded. Existing Postgres, Keycloak, Redis, MinIO, ClamAV, and Mailpit containers were healthy; no containers were recreated and no volumes were removed.
- Recovered the verified isolated O-12 test database `motionexai_test_o12_20261207_a1b2c3d4`. The centralized `assertIsolatedTestDatabase()` guard verified the actual database identity and restricted `motionexai_app` / `motionexai_migrator` roles before fixtures or migrations.
- The protected demo database was inspected read-only only. No demo fixtures, migrations, restarts, or promotion were performed. No object-storage contents were changed.

## Migration verification

Migration 14 is `20261213010000_expand_enterprise_notifications`.

| Verification | Result |
| --- | --- |
| Fresh installation on isolated `motionexai_test_o14fresh_20261209_e0b4380f0193` | Passed; all 14 migrations applied and Prisma reports up to date |
| Upgrade on isolated O-12 test DB from the existing 13-migration schema | Passed; migration 14 applied and Prisma reports up to date |
| Protected demo schema readiness | Failed closed as expected at 13 applied migrations; no write attempted |
| Readiness with an isolated 13-migration schema | Failed closed as expected |
| Readiness with a wrong runtime role | Failed closed as expected before connecting |

Exact migration inventory, in order:

1. `20261204201424_init_tenant_foundation`
2. `20261205010000_add_auth_sessions`
3. `20261205020000_add_membership_user_scoped_select`
4. `20261206010000_add_rbac_invitations_audit`
5. `20261207010000_add_departments_teams_channels`
6. `20261208010000_add_durable_messaging`
7. `20261209010000_add_secure_files`
8. `20261209020000_add_global_search_indexes`
9. `20261210010000_add_meetings`
10. `20261211010000_add_announcements`
11. `20261211020000_add_work_tasks`
12. `20261212010000_add_notifications`
13. `20261212020000_add_conditional_access`
14. `20261213010000_expand_enterprise_notifications`

The 13 migrations present at checkpoint `85609a7` are unchanged. The verification added no migration.

## Authorization and functional acceptance

### R-088 — predicate consistency

`enterpriseFilters()` now requires active departments, matching `loadScope()`. Owner/admin task-assignee and review predicates now match `canReadTask()` / `canManageTask()` even when the assignee loses eligibility; non-admin scope restrictions remain. No domain authorization policy was weakened.

Actual PostgreSQL coverage exercised archived announcement departments, archived task departments and teams, assignee scope loss, suspended assignees, manager transfer, owner/admin access, ordinary employee denial, worker eligibility, list/unread consistency, and direct reads. All passed. Notification access still follows current resource authorization, including scope loss.

### Executed test evidence

| Suite / check | Result |
| --- | ---: |
| O-13B enterprise notification PostgreSQL acceptance (eight original cases plus R-088 regression) | 9 passed |
| Notification PostgreSQL integration, including authenticated two-user realtime synchronization | 7 passed |
| Announcement and task database acceptance, including R-065 expired scheduled announcement cancellation without publication notification | 2 passed |
| Membership lifecycle regressions | 9 passed |
| Department/team/channel regressions | 26 passed |
| Conditional-access regressions | 8 passed |
| Complete messaging PostgreSQL and Socket.IO test file | 9 passed, 1 opt-in diagnostic skipped in ordinary suite |
| R-087 standalone performance diagnostic | 1 passed; independently executable and cleaned up its gateways, sockets, HTTP servers, samplers, and instrumentation |
| Frontend shell navigation direct-route/refresh/workspace-state tests | 4 passed |

Across the database integration batches above: **70 passed, 1 skipped, 0 failed assertions**. The standalone diagnostic and frontend run add **5 passed**. An initial frontend invocation used the app-relative path against a root-level include pattern and found no test files; rerunning from the monorepo root passed all four tests. The R-087 diagnostic is opt-in and is not included in the ordinary messaging-suite pass count.

Duplicate event/idempotency, transaction rollback, preference enforcement, authorization scope loss, unread accuracy, restart recovery, and actual two-user notification delivery were covered by the acceptance tests. The realtime case verified that the authorized recipient received the content-free notification event and the sender did not; the durable history contained the recipient's notification.

## R-086 — authorization filtering and performance

Notification list page queries now apply category-specific resource authorization predicates in PostgreSQL, fetch at most 51 candidates per disjoint category, merge those bounded windows, and perform at most 50 final resource authorization checks for a returned page. Unread counts remain exact and are calculated over all authorized unread rows; no history is silently truncated. Existing tenant authorization transactions and advisory locks remain in place.

The isolated PostgreSQL synthetic-history probe measured four list runs at each size and captured `EXPLAIN (ANALYZE, BUFFERS)` for announcement count/page predicates after `ANALYZE` on the fixture tables:

| Synthetic history | List p50 / p95 | Unread SQL p50 / p95 | Exact unread | Page candidates / resource checks | Announcement count plan exec / planning | Page plan exec / planning |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 230.77 / 240.59 ms | 5 / 5 ms | 100 | 50 / 50 | 0.758 / 4.086 ms | 0.848 / 4.238 ms |
| 2,000 | 435.80 / 452.54 ms | 166 / 210 ms | 2,000 | 50 / 50 | 91.27 / 3.242 ms | 0.590 / 3.125 ms |

The PostgreSQL plans confirmed resource authorization remained in the database predicates. Application-side resource checks stayed at 50 for both history sizes. Exact unread aggregation grows with authorized history; at 2,000 records the measured unread SQL is 166 ms p50. This is not silently capped, and the larger sample is a measurable latency risk for very large histories.

Recipient fan-out transaction samples were:

| Recipients / reviewers | 1 | 25 | 100 |
| --- | ---: | ---: | ---: |
| Announcement recipients | 10.73 ms | 15.53 ms | 31.45 ms |
| Task review recipients | 8.07 ms | 10.91 ms | 20.96 ms |

The query-shape split removed a cross-category `OR` join that made earlier synthetic plans scan unrelated notification domains. With the final analyzed fixture the 2,000-row page plan executed in 0.590 ms. The full notification list p50 still rose from 230.77 ms at 100 records to 435.80 ms at 2,000, and unread aggregation rose to 166 ms p50. Retain monitoring at production-like history sizes; do not truncate unread counts or relax authorization to improve these values.

### Comparable O-13C workload

The same isolated O-13C 40-message workloads were repeated with matching fixture size and concurrency after integration. Direct service acknowledgement p50 / p95 at concurrency 1/4/8 was **27.5/62.9**, **71.8/2110.9**, and **111.5/2143.4 ms**. HTTP acknowledgement was **53.2/96.3**, **120.8/167.4**, and **212.0/296.8 ms**. The service c4/c8 long tails remain material; advisory lock waits were not sampled in this run, and no lock/authorization changes were made.

The O-13C report's prior service c4/c8 p95 values were approximately 2.1–2.2 s, so those tails remain in the same range. HTTP acknowledgement p95 at c4/c8 was 167/297 ms compared with prior approximately 216–476 ms. Notification worker processing took 2.332 s for 120 direct jobs and 2.470 s for 120 HTTP jobs, drained in three batches. Actual Socket.IO recipient delivery delivered 40/40; request-to-event p50/p95 was 2.335/2.546 s and event-before-ack count was zero. The comparable prior repeat had lower request-to-event medians but a first run outlier in the same range; report this as variable delivery latency, not a controlled improvement. All runs are local synthetic measurements and are not a controlled comparison to O-10R.

## R-089 — startup schema preflight

`Start-MotionexAI-O14.ps1` now performs a read-only database/schema preflight against the database selected by the existing protected runtime configuration, validates the actual restricted runtime and migrator identities, checks the exact 14-entry completed migration ledger, and only then starts the O-13A launcher. The child exit code is propagated. CoreOnly and FullStack modes remain explicit; FullStack requires healthy LiveKit. `Start-MotionexAI-O13A.ps1` was preserved unchanged.

The readiness helper passed on the isolated migration-14 database and failed closed for the 13-migration schema, an incorrect runtime role, and the protected demo's current migration-13 ledger. Launcher syntax and child nonzero-exit propagation were checked with isolated/safe probes. The real demo launcher was not invoked.

## Build and migration status

- Monorepo typecheck: passed across all seven packages and four apps.
- Production build: passed across all packages and apps. Next.js completed compilation, static generation, and build tracing. It printed the known ESLint `react-hooks` plugin conflict warning; this pre-existing lint configuration conflict remains deferred and did not fail the production build.
- Prisma migration status: fresh and upgraded isolated databases both report all 14 migrations up to date.
- Prisma schema did not change during O-14R; migration 14 was validated through both isolated paths.

## Correction register dispositions

| Register | Disposition |
| --- | --- |
| R-059 | Unresolved; old LiveKit JWT reuse against a retired room remains observed. No media-security completion claim. |
| R-065 | Preserved and verified; expired scheduled announcements cancel with `acknowledgement_deadline_elapsed` and produce no publication notification. |
| R-069 | Archived-channel history uses authorized history-read access; posting permission is not substituted. Private membership removal, suspension, and cross-tenant denial remain covered by existing authorization regressions. |
| R-086 | Database-side authorized filtering implemented and measured. Exact unread work still scales with authorized history; larger-history latency is reported above. |
| R-087 | Standalone diagnostic isolation/cleanup correction verified; complete ordinary messaging test file also executed. |
| R-088 | Predicate differences reconciled with domain policies and PostgreSQL regressions passed. |
| R-089 | Read-only, migration-aware fail-closed startup preflight and child-exit propagation implemented and checked. |

## Safe local demonstration promotion procedure

Do not perform these steps until Garvit explicitly approves applying migration 14 to the specific local demonstration database. No database reset, volume recreation, fixture test, object-storage change, external exposure, or remote deployment is part of this procedure.

1. Keep the current O-12 application running while obtaining the specific migration-14 promotion approval. Confirm an existing verified local database backup/recovery point is available before an approved migration. If one is unavailable, stop and arrange a separately approved backup/recovery step.
2. From the repository PowerShell session, read the protected runtime file and `apps/api/.env` in memory only. Confirm the target remains `motionexai_demo_o12`, runtime identity is `motionexai_app`, and migration identity is `motionexai_migrator`. Do not print or copy secrets.
3. Only after approval, derive temporary process-only Prisma URLs from those protected values. Bind the runtime URL to the exact protected runtime database; bind the migrator URL to the same host, port, and database path. Run this from the repository root. It does not write credential values to files or display them:

   ```powershell
   $runtimePath = Join-Path $env:LOCALAPPDATA 'MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5\runtime.json'
   $runtimeUrl = [uri](Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json).DATABASE_URL
   $apiEnvPath = Join-Path (Get-Location) 'apps\api\.env'
   $migrationLine = Get-Content -LiteralPath $apiEnvPath | Where-Object { $_ -match '^\s*DATABASE_MIGRATION_URL\s*=' } | Select-Object -First 1
   $migrationUrl = [uri](($migrationLine -split '=', 2)[1].Trim().Trim('"').Trim("'"))
   if ($runtimeUrl.AbsolutePath.TrimStart('/') -ne 'motionexai_demo_o12' -or
       [uri]::UnescapeDataString($runtimeUrl.UserInfo.Split(':')[0]) -ne 'motionexai_app' -or
       [uri]::UnescapeDataString($migrationUrl.UserInfo.Split(':')[0]) -ne 'motionexai_migrator') { throw 'Protected database identity mismatch.' }
   $migrationBuilder = [System.UriBuilder]::new($migrationUrl)
   $migrationBuilder.Host = $runtimeUrl.Host
   $migrationBuilder.Port = $runtimeUrl.Port
   $migrationBuilder.Path = $runtimeUrl.AbsolutePath
   $oldRuntimeUrl = $env:DATABASE_URL
   $oldMigrationUrl = $env:DATABASE_MIGRATION_URL
   try {
       $env:DATABASE_URL = $runtimeUrl.AbsoluteUri
       $env:DATABASE_MIGRATION_URL = $migrationBuilder.Uri.AbsoluteUri
       pnpm --filter @motionexai/api exec prisma migrate deploy --schema prisma/schema.prisma
       if ($LASTEXITCODE -ne 0) { throw 'Prisma migrate deploy failed.' }
   } finally {
       $env:DATABASE_URL = $oldRuntimeUrl
       $env:DATABASE_MIGRATION_URL = $oldMigrationUrl
   }
   ```

   Do not use `migrate reset`, `db push`, or a demonstration fixture suite. This command is prepared for Garvit's approval and was not run against the demo during O-14R.
4. Run `./Start-MotionexAI-O14.ps1 -Migration14DatabasePromotionApproved -Mode CoreOnly`. Its read-only preflight must verify the expected actual database, restricted runtime/migrator roles, and exact 14/14 completed migration inventory before it starts O-13A. Use `-Mode FullStack` only when meeting media is required and the launcher confirms healthy local LiveKit.
5. Verify local web/API health and perform the focused manual acceptance below. If migration, preflight, or startup fails, follow only an explicitly approved recovery plan; do not improvise a database rollback.

The approval switch is a guard, not approval by itself. This report does not authorize or execute these promotion steps.

## Focused manual acceptance checklist

- Sign in using the existing pilot identity; confirm the expected O-12 workspace and existing data remain.
- Publish an immediate announcement and a scheduled announcement; verify recipient-scoped durable notification, preferences, authorized deep link, direct refresh, and correct announcement selection.
- Verify an expired-acknowledgement scheduled announcement cancels with the audit reason and no publication notification.
- Assign/reassign a task; submit a review; approve/reject and cancel. Verify current recipients, notification preference behavior, and exact task selection on navigation.
- Open an archived channel notification only when authorized history-read access permits it; verify posting-only privilege does not grant historical visibility.
- Switch workspaces and confirm stale resource selection clears. Verify deleted or inaccessible targets fail safely.
- Confirm notification unread/read state synchronizes for two authorized users and that unauthorized/suspended users receive no protected notification data.
- For media, treat R-059 as unresolved; do not rely on old-token immediate invalidation.

## Changed source inventory and recoverability

O-14R source corrections are limited to:

- `Start-MotionexAI-O14.ps1`
- `scripts/check-o14-migration-readiness.cjs` (new)
- `apps/api/src/notifications/enterprise-access.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/__tests__/enterprise.postgres.test.ts`
- `apps/api/src/notifications/__tests__/notifications.postgres.test.ts`

The focused sanitized source delta and SHA-256 manifest are delivered separately. A local Git checkpoint contains only these six source files and this verification report; unrelated pre-existing working-tree files and deletions are excluded.
