# O-14 Consolidated Enterprise Notification Integration

Date: 2026-12-09  
Disposition: Integrated source candidate; **not production-ready** pending isolated PostgreSQL/migration acceptance and post-integration performance evidence.

## Gate 0 — Evidence and recovery

- The repository was at O-12 commit `b5a8c14` with O-13A/O-13C work in the working tree. Unrelated screenshot deletions, recovery files, and other delivery archives were left untouched.
- A local recovery commit, `08e78db` (`checkpoint verified O-13A and O-13C work`), contains only the O-13A startup procedure, R-065 announcement correction and regression, O-13A task manager-transfer regression, and O-13C diagnostic/report. It excludes unrelated changes.
- `Start-MotionexAI-O13A.ps1`, `O13A_REPORT.md`, and `O13C_PERFORMANCE_REPORT.md` remain preserved.
- Candidate archive SHA-256: `5D982FC6FC870D52D522AA1655E9CF5B0E0D31685D0D8FEC56B10563E9735FBB`. `Expand-Archive` completed and all 13 entries in `O13B_SOURCE_SHA256SUMS.txt` matched. The archive contains 13 files; its included source manifest is verified.
- The candidate overlap patch did not apply to the working source because multiple hunks targeted files that had drifted from its declared O-12 bases. No blind patch application or full-file replacement was used. All 14 shared-file targets were reviewed and merged semantically.
- The pre-integration reference is the isolated synthetic workload recorded in [O13C_PERFORMANCE_REPORT.md](O13C_PERFORMANCE_REPORT.md). It is not an O-10R comparison.

## Integrated behavior

- Announcement publication now enqueues recipient-scoped jobs in the same source transaction for both immediate and scheduled publication. Scheduled publications use their actual publication-time recipient snapshot. Cancelled/ineligible scheduled announcements do not call the publication hook.
- Task creation/assignment, reassignment, review submission, approval, rejection, and cancellation enqueue durable jobs from the existing task history/audit transaction. Assignment notices follow the current assignee. Review notices go to currently authorized independent reviewers. Ordinary edits, starts, and completion without review do not create notifications.
- The existing notification processor, durable states, retries, idempotency, REST list/read endpoints, unread count, change hint, and polling fallback remain the only delivery pipeline. Preference defaults enable announcements/tasks. Read state remains independent from announcement acknowledgement and message receipts. No historical backfill was added; disabling a preference suppresses future processing only.
- Notification reads recheck current tenant membership and resource authorization. Former assignees and reviewers whose scope/role was removed lose protected access to those records. Announcement reads require the publication snapshot and current audience eligibility.
- R-069 is integrated: history visibility checks the channel `read` policy; new channel notification production explicitly checks `post`. Tenant matching remains explicit.
- R-086 is addressed in source: announcement/task visibility is expressed as tenant-aware relational predicates used by both unread count and page queries. The list does not enumerate all historical resources tied to a recipient. Current active organization scope is loaded once; page target checks are capped at 50. The SQL plan and resource workload still require PostgreSQL measurement before release.
- Deep links use authenticated exact-resource GETs and tenant-bound navigation state. Announcement/task selections are restored only for the matching workspace/page, fetched independently of list filters, cleared on workspace changes, and fail closed on denied/deleted targets.
- Existing O-01/O-02/O-03 authorization paths and the O-13A task manager-transfer regression were not relaxed.

## Migration inventory

The expected inventory is 14 migrations. The first 13 files are unchanged; only the final additive migration is new.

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
14. `20261213010000_expand_enterprise_notifications` — added

The new migration adds default-enabled preference columns, nullable resource references with tenant-aware foreign keys/indexes, and a fail-closed replacement target check. It does not backfill notifications or alter RLS policies/grants. No migration was applied. Prisma 6.19.3 schema validation passed and the client generated successfully.

## R-087 diagnostic reliability

The performance test now requires `O13C_RUN_PERFORMANCE=1`, creates separate synthetic owner/member identities and a conversation within its own fresh workspace, and no longer uses tokens that earlier tests can revoke/suspend. PostgreSQL samplers stop in `finally`; instrumentation methods are restored in `finally`; notification service, sockets, gateway, and HTTP servers close on completion/failure. Existing ordinary messaging tests remain in the suite. Source typecheck passed. The diagnostic itself was **not executed** because no isolated DB URLs/opt-in were configured and Docker was unavailable.

## R-085 startup modes and R-059

Added `Start-MotionexAI-O14.ps1` with explicit `CoreOnly` and `FullStack` modes. `FullStack` waits for local LiveKit health before starting the verified application procedure. The script requires `-Migration14DatabasePromotionApproved`; it was syntax-reviewed only and was not run. LiveKit ports in the existing Compose file bind to localhost. The O-13A startup script itself was not edited.

R-059 remains unresolved. O-14 does not claim immediate invalidation of previously issued LiveKit JWTs or media-security completion.

## Verification results

| Check | Result |
|---|---|
| Candidate archive extraction and 13-entry source manifest | Passed |
| Prisma schema validation | Passed |
| Prisma client generation (6.19.3) | Passed |
| Shared package builds | 7/7 passed |
| App TypeScript checks | 4/4 passed |
| API, desktop, worker compilation | Passed |
| Next.js production build | Passed; existing `react-hooks` ESLint plugin conflict warning remains |
| Full Vitest workspace run | 247 passed, 149 skipped, 0 failed (53 files: 38 passed, 15 skipped) |
| Focused notification/announcement/task/navigation run | 43 passed, 8 skipped, 0 failed |
| O-13B PostgreSQL acceptance | 8 skipped by isolated-DB gate |
| Existing notification PostgreSQL integration | 6 skipped by isolated-DB gate |
| Announcement/task PostgreSQL acceptance | 2 skipped by isolated-DB gate |
| Messaging/Socket.IO PostgreSQL suite | 10 skipped by isolated-DB gate |
| Membership, conditional-access, search, files, and meeting PostgreSQL suites | Skipped by isolated-DB gate |
| Fresh-install and 13-to-14 upgrade migration checks | Not executed |
| Two-user live notification synchronization | Not executed |
| Standalone O-13C performance diagnostic | Not executed |
| Manual browser/navigation acceptance | Not executed |

The centralized helper found no isolated test configuration in the shell; both repository environment files identify the protected `motionexai` database. Database-backed tests were not redirected to it. Docker reported that the local engine was unavailable. No fixture, migration, database reset, or object-storage operation was performed.

## Performance comparison

Pre-integration O-13C evidence used 40-message workloads at concurrency 1/4/8 and separately measured direct service acknowledgement, HTTP acknowledgement, recipient Socket.IO delivery, notification worker fan-out, and query/authorization timing. Representative pre-integration direct-service p50 was 37–43 ms at concurrency 1 and 166–204 ms at concurrency 8; HTTP p50 was 79–84 ms at concurrency 1 and 310–330 ms at concurrency 8. O-13C delivered 40/40 synthetic recipient messages and processed batches of 120 notification jobs in about 3.06–3.62 seconds.

No post-integration database measurements were possible. Therefore there is no controlled before/after latency, unread-count latency, resource-authorization workload, or announcement/task recipient fan-out result. R-086's bounded query design is implemented, but its database execution plan and performance remain a release blocker. No performance improvement or regression is claimed.

## Correction register

| Correction | Disposition |
|---|---|
| R-065 — elapsed acknowledgement deadline cancels scheduled announcement with audit reason | Preserved. Acceptance now asserts `acknowledgement_deadline_elapsed` and zero publication notifications; PostgreSQL execution is pending. |
| O-13A task manager-transfer regression | Preserved in checkpoint and covered by the existing task policy regression. |
| R-069 — archived-channel history notification visibility | Implemented; 3 focused policy/producer cases passed. PostgreSQL channel acceptance remains skipped. |
| R-086 — unbounded historical resource reads | Candidate resource enumeration removed and database-side predicates added; one focused predicate test passed. PostgreSQL workload/performance evidence is pending; production readiness withheld. |
| R-087 — order-dependent performance test | Independent fixtures, explicit opt-in, and cleanup/restoration paths implemented; diagnostic execution is pending isolated DB access. |
| R-059 — old JWT reuse against retired media room | Still unresolved; no immediate invalidation claim. |
| R-085 — explicit core/full-stack startup | Added; syntax-reviewed, not run. |

## Safe local demonstration promotion

The running demonstration was not migrated or restarted. Before any migration-14 demonstration build is started:

1. Provision a purpose-named isolated PostgreSQL database and verify runtime/migrator identities through `assertIsolatedTestDatabase`.
2. Run fresh-install and migration-13 upgrade checks plus all PostgreSQL acceptance suites there. Capture the R-086 workload and post-integration O-13C performance samples.
3. Verify a recoverable database backup/restore plan and keep object-storage contents unchanged.
4. Prepare the migration-14 database promotion plan and obtain Garvit's explicit approval for that specific database promotion.
5. Only after approval, apply the additive migration with the migrator role, confirm the recorded schema inventory, and start the prepared migration-14 build. Use `Start-MotionexAI-O14.ps1 -Mode CoreOnly -Migration14DatabasePromotionApproved` or `-Mode FullStack -Migration14DatabasePromotionApproved` as appropriate.
6. If migration, smoke checks, or identity checks fail, leave the old demo process/database untouched and stop the promotion. Do not reset or destructively synchronize the database.

## Focused manual acceptance checklist

After isolated database verification and approved local promotion:

1. Publish an announcement immediately and schedule another; verify recipient-scoped records, no duplicates after repeated processing/restart, and correct unread/read behavior.
2. Let a scheduled announcement's acknowledgement deadline elapse; verify cancellation audit reason `acknowledgement_deadline_elapsed` and no publication notification.
3. Assign/reassign a task, submit for review, reject, resubmit, approve, and cancel; verify each event reaches only current authorized recipients.
4. Disable announcement/task preferences; verify future jobs are suppressed while previously authorized ready history remains visible.
5. Remove a former assignee/reviewer from scope and suspend a member; verify list, unread count, and direct-read endpoints deny protected resource history.
6. For archived public channels verify authorized history remains visible while posting is denied. For private channels verify membership removal denies notification history and reads.
7. Open announcement/task notifications while a restrictive list filter is active; verify the exact resource loads. Refresh the selected page, switch workspaces, and verify selection restores only in the original tenant.
8. Try deleted, foreign-tenant, and inaccessible resource targets; verify safe not-found/error states and no stale detail remains.
9. With two synthetic users connected, verify realtime notification-change synchronization and polling recovery without notification content in the hint.
10. Run `O13C_RUN_PERFORMANCE=1` against isolated fixtures and record the diagnostic's service, HTTP, delivery, worker, history, unread, authorization, and fan-out measures.

## Changed-file inventory

The 29-file O-14 source delta is captured in `MotionexAI_O14_Consolidated_Notifications.zip`; `O14_SOURCE_SHA256SUMS.txt` contains and verifies the per-file SHA-256 manifest. The report and manifest are separate deliverables.

- Archive SHA-256: `984A7F28B273BADF79661704481A947EF07697C3ADE54E8A1FC1AB2A199071DD`.
- Manifest SHA-256: `71B7CB518635CC2ECB01A2E49C2F7C38F2D5D491C5C4E35D5D1DCA3722E2F512` (29 source entries, verified after extraction). The bundle excludes environment files, runtime credentials, generated builds, database files, unrelated artifacts, and the O-12 recovery directory.

Changed-file inventory:

- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261213010000_expand_enterprise_notifications/migration.sql`
- `apps/api/src/__tests__/o12-integration.postgres.test.ts`
- `apps/api/src/announcements/__tests__/database.acceptance.ts`
- `apps/api/src/announcements/announcements.service.ts`
- `apps/api/src/database/test-database.ts`
- `apps/api/src/messaging/__tests__/messaging.postgres.test.ts`
- `apps/api/src/notifications/notification-intents.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/policy.ts`
- `apps/api/src/tasks/tasks.service.ts`
- `apps/api/src/notifications/enterprise-access.ts`
- `apps/api/src/notifications/enterprise-intents.ts`
- `apps/api/src/notifications/enterprise-policy.ts`
- `apps/api/src/notifications/__tests__/channel-history.test.ts`
- `apps/api/src/notifications/__tests__/enterprise-access.test.ts`
- `apps/api/src/notifications/__tests__/enterprise-policy.test.ts`
- `apps/api/src/notifications/__tests__/enterprise.postgres.test.ts`
- `apps/web/components/announcements/announcements-workspace.tsx`
- `apps/web/components/notifications/notifications-workspace.tsx`
- `apps/web/components/shell/app-shell.tsx`
- `apps/web/components/tasks/tasks-workspace.tsx`
- `apps/web/lib/announcements-api.ts`
- `apps/web/lib/shell-navigation.ts`
- `apps/web/lib/tasks-api.ts`
- `apps/web/lib/__tests__/o13b-navigation.test.ts`
- `packages/contracts/src/notifications.ts`
- `Start-MotionexAI-O14.ps1`
- `scripts/export-o14-sanitized-source.ps1`
- `O14_INTEGRATION_REPORT.md`


