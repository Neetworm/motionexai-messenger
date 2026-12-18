# M26P Promotion Readiness

Date: 2026-12-18 (Asia/Calcutta)
Source checkpoint: `fc7c1708f00559c80e174601559f60c708a691dd`
Branch: `feature/m26-collaborative-spreadsheets`

## Decision

**LOCAL PROMOTION COMPLETE.** After explicit project-owner approval, migration 15 was applied only to `motionexai_demo_o12`, then the approved O-15 CoreOnly launcher started the integrated application. The protected runtime target remains the same. Authenticated end-user spreadsheet acceptance remains for the project owner.

## Database-selection finding

The prior 5/15 reading used root `.env`, which points to database `motionexai`. Live read-only `prisma migrate status` confirms that database has only the first five of 15 migrations applied. The protected runtime config at `%LOCALAPPDATA%\MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5\runtime.json` selects `motionexai_demo_o12` as `motionexai_app`. The matching migrator URL was rebound in process memory to that same database. The O-14 read-only preflight passed on the actual connections: restricted runtime and migrator roles, exactly 14 completed expected migrations. This confirms the reported discrepancy was a wrong database selection, not an incomplete demo ledger.

The live demo counts before and after all M26P work were unchanged:

| Table | Rows |
| --- | ---: |
| organizations | 5 |
| users | 2 |
| memberships | 9 |
| channels | 12 |
| conversations | 13 |
| messages | 26 |
| announcements | 1 |
| work_tasks | 1 |
| notification_jobs | 5 |
| notification_preferences | 1 |

Before promotion, API/web ports 3000/3001 were quiescent and the database had zero other `motionexai_app` or `motionexai_migrator` sessions. After approval, exactly migration 15 was applied. The post-migration check reports 15/15 and confirms the existing representative row counts are unchanged. All five spreadsheet tables have enabled and forced RLS. Core Docker services were healthy, including PostgreSQL, Keycloak, Redis, MinIO, Mailpit and ClamAV. LiveKit is optional for CoreOnly.

## Protected backup and isolated rehearsal

A fresh PostgreSQL custom-format dump was written under the existing protected recovery directory:

`%LOCALAPPDATA%\MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5\promotion-recovery\M26P_20261218\motionexai_demo_o12_pre_m15_20261218.dump`

- 222,600 bytes; `pg_restore --list` succeeded with 346 TOC entries.
- SHA-256: `74839d905724d5545229d0db8ae2bf088539b001b868a77c9007f4e1dd11b510`.
- The containing directory has inheritance disabled and a single full-control ACL for the current Windows user.

The dump was restored into `motionexai_test_m26p_20261218_7f3b2a91`, created with owner `motionexai_migrator`. Before migration it passed the O-14 identity/role/14-migration gate and retained the demo's representative counts. `prisma migrate deploy` applied only migration `20261214010000_add_collaborative_spreadsheets` to this isolated clone. Prisma then reported all 15 migrations up to date; all five spreadsheet tables had ENABLE and FORCE RLS.

M26 PostgreSQL/Socket.IO acceptance passed 5/5 tests on the restored clone. The full regression suite passed 366 tests across 50 files; 54 tests across 7 files were skipped by existing environment-specific gates. The broader suite created additional test fixtures in the clone, so the clone was removed afterward. The protected demo counts and 14-migration ledger were rechecked and unchanged. The O-15 preflight passed against the isolated 15/15 clone and failed closed against the protected demo at 14/15. The isolated clone has been removed. The protected backup remains.

A final fresh quiesced-database backup was created immediately before the approval boundary at:

`%LOCALAPPDATA%\MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5\promotion-recovery\M26P_20261218\motionex_demo_o12_quiesced_pre_m15_20261218.dump`

- 222,600 bytes; `pg_restore --list` succeeded with 346 TOC entries.
- SHA-256: `7e860c0a3b6226b401c54fc289279b0ef28558604bcd2522f0c35ae53b6e1e38`.
- File ACL inherits from the protected recovery folder and grants access only to the current Windows user.
- Restored to a uniquely named isolated database and verified 14/14 plus matching representative counts; that validation database was dropped after checking zero sessions.

The earlier isolated M15 clone was used for the O-14 runtime compatibility smoke. O-14 API health returned 200; an unauthenticated protected notification route returned 401; the authenticated route returned 200 and did not surface the unsupported `spreadsheet_shared` notification; the O-14 web homepage returned 200. The clone and final-backup validation database were dropped after confirming zero sessions; no M26P test databases remain.

## Migration 15 compatibility review

Migration 15 is additive to the M14 schema: it creates tenant-scoped spreadsheet tables, keys, indexes and FORCE RLS policies; adds a nullable spreadsheet target and default-true preference; and replaces the notification-target check while retaining existing message, meeting, announcement and task cases. It does not rewrite existing business rows. Prisma validation passed, and the complete restore-plus-upgrade rehearsal succeeded.

The accepted pre-M26 source was built outside the active checkout from source checkpoint `9a9aaf019dcaf95901c5244a50f433fad06a8601`. `pnpm typecheck` and the production `pnpm build` passed; web build ID: `IQsUIziEsavenj4YHD9UU`. The O-14 API and web application were runtime-tested against the isolated M15 clone above.

The recovery artifact is outside the active checkout at `%LOCALAPPDATA%\MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5\promotion-recovery\M26P_O14_ROLLBACK_20261218\`. It includes source archive `o14-source-9a9aaf019dcaf95901c5244a50f433fad06a8601.zip` (SHA-256 `4e655924dc1edd70172e828c4b325e48f58e8fb2dc68e675a89cc9a8cf422ea6`), isolated compiled API/web/package outputs, and `O14_ROLLBACK_BUILD_SHA256SUMS.txt`. All 777 manifest entries were recomputed and matched. The archive and compiled-output manifest contain no environment files or credentials.

## O-15 startup and runtime verification

`Start-MotionexAI-O15.ps1` was adapted from the verified O-14 launcher and preserves its protected runtime configuration checks, frontend build freshness check, hidden O-13A startup invocation, health checks, and CoreOnly/FullStack behavior. It requires `-Migration15DatabasePromotionApproved`, uses `scripts/check-o15-migration-readiness.cjs`, and the read-only checker requires the exact 15-migration inventory and restricted roles. PowerShell parsing passed for O-14 and O-15; Node syntax validation passed for the O-15 checker. The O-15 checker passed on the isolated 15/15 clone and on the promoted demo.

Current O-15 API/web production artifacts were present. Web build ID `rm7lLhGrIzRx-M7bbWIyK` is newer than `.env.local`; required OIDC/API public configuration matched the protected runtime. The O-15 CoreOnly launcher passed its checks and started API PID 24652 and web PID 8460. Independent post-start probes returned API health 200, protected API 401, web 200, and Keycloak OIDC discovery 200 with issuer and authorization/token endpoints. These checks establish service/authentication readiness, not an interactive signed-in spreadsheet acceptance.

## Authenticated spreadsheet acceptance checklist

Complete this in the browser after OIDC sign-in at `http://localhost:3000`:

1. Confirm the expected existing workspace opens and existing channels, messages, tasks and notifications remain visible.
2. Open Sheets/Spreadsheets in the integrated workspace. Create a spreadsheet, rename it, enter text and a number, reload, and confirm the values persist.
3. Share with two existing active members in the same workspace, one as Editor and one as Viewer. Confirm each recipient sees the document in Shared with me and can open it.
4. With owner and editor sessions open, edit different cells simultaneously and confirm both updates reach both sessions. Edit the same cell from two sessions using a stale version and confirm the stale write receives a visible conflict and reconciliation.
5. Confirm the Viewer receives live updates but cannot edit. As Owner, change a role and verify the permission update takes effect; revoke a collaborator and confirm subsequent REST/socket access is denied and the document disappears from their authorized listing.
6. Disconnect and reconnect one session, then confirm it resynchronizes to the latest revision without losing persisted edits. Switch workspaces and confirm old spreadsheet subscriptions and state are cleared.
7. Confirm the owner can delete the test spreadsheet after acceptance and verify the action in existing audit/notification flows as applicable.

Interactive OIDC sign-in and multi-user browser behavior were not exercised by this automated runtime check. Do not report these acceptance items as passed until tested with authorized workspace accounts.

## Rollback

If the new application fails after migration 15, stop only the verified API/web child processes. Keep the database at migration 15; do not run a down migration or restore over the demo. Restore the checksummed pre-promotion O14 application artifacts to the application output paths, then use the O-15 15-migration readiness gate to start the previous application against the unchanged database. Spreadsheet documents and grants remain stored but will be unavailable in the older UI. If data corruption is suspected, keep the app stopped and rehearse restore into another isolated database; replacing the protected demo remains a separate explicitly approved recovery action.

The seven pre-existing `docs/images/` deletions remain unstaged and untouched. No remote push, production deployment, runtime-target switch, storage write, or volume operation occurred. The approved local demo migration and application startup were completed.
