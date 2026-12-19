# M26 spreadsheet change notifications

Date: 2026-12-18

## Implementation

Cell edits now enqueue persistent `spreadsheet_changed` notification jobs in the same tenant-scoped transaction as the persisted cell, revision, edit operation, and realtime outbox event. Recipients are the active spreadsheet owner and active collaborators, excluding the acting membership. Existing notification processing applies a new `spreadsheetChanges` preference, rechecks active membership and current spreadsheet access, and publishes its existing content-free `notification:changed` hint. Notification targets retain the spreadsheet ID, so the current notification UI opens the exact document. No cell contents are included in notifications.

An exact edit-operation retry returns its original result before queuing jobs. A stable per-document, per-recipient five-minute event key plus the existing unique notification-job constraint groups repeated and concurrent edits. A permission revocation or suspension before processing suppresses the pending job; after delivery, current authorization filters the notification list and read endpoint.

Revocation events are now limited to sockets currently subscribed to the spreadsheet being revoked. This prevents an unrelated document revocation from surfacing in another open spreadsheet session.

Migration `20261218010000_add_spreadsheet_change_notifications` adds the preference and permits the new notification kind in the existing target constraint. Existing migrations were not modified. O16 startup/preflight files are prepared; O15 launcher remains unchanged.

## Verification

- Spreadsheet/notification policy and service tests plus PostgreSQL/Socket.IO spreadsheet tests: **26 passed across 3 files**.
- Persistent notification and enterprise notification PostgreSQL suites, plus messaging PostgreSQL/Socket.IO suite: **25 passed, 1 environment-gated messaging test skipped across 3 files**.
- Web spreadsheet/session, authentication/workspace, messaging, and file API tests: **48 passed across 5 files**.
- API and web TypeScript checks passed. API production compilation passed to a temporary output directory. Web production build passed to a separate `.next/m26-notification-build` directory, leaving the served O15 build ID unchanged. The build printed the repository's existing React Hooks ESLint plugin conflict; Next completed and exited successfully. Its automatic `tsconfig.json` edit was restored.
- Migration 16 was deployed only to the uniquely named isolated test database; the O16 read-only readiness gate verified 16/16 migrations and restricted runtime/migrator identities. Tests finished with zero open sessions and that test database was removed.
- Protected `motionex_demo_o12` was read-only checked at 15/15. The running API and web remained healthy (200/200), with protected API access returning 401 without a session. No protected migration, database write, process restart, storage change, credential change, or remote push occurred.

## Deployment steps remaining

Deployment has not been performed. After a separately approved M16 promotion:

1. Quiesce application writes, preserve a fresh verified backup, and rehearse its restore in an isolated database.
2. In a process-scoped shell, route `DATABASE_MIGRATION_URL` to the same verified `motionex_demo_o12` target identified by the protected runtime config; run `pnpm --filter @motionexai/api prisma:migrate`. Do not use the repository `.env` target without checking it: it currently selects a different database.
3. Run `scripts/check-o16-migration-readiness.cjs` through `Start-MotionexAI-O16.ps1` preflight and verify 16/16 before application startup.
4. Build API and web artifacts using the protected runtime's existing configuration, then run `Start-MotionexAI-O16.ps1 -Mode CoreOnly -Migration16DatabasePromotionApproved`. The launcher does not migrate the database.
5. Verify health, OIDC sign-in, owner/editor/viewer change alerts and navigation, edit deduplication, preferences, revocation, existing messaging, and file behavior.

Keep the database at migration 16 for any application-only rollback; restore the protected O15 artifacts and use the migration-16 readiness gate. Do not down-migrate or restore over the protected database automatically.

## Follow-on spreadsheet plan

- **Formulas:** introduce a shared parser and deterministic evaluator (no dynamic code execution); store formula input as canonical cell input, compute a dependency graph with explicit cycle/error states, and publish calculated values with revisions. Start with arithmetic and cell/range references.
- **Formatting and worksheets:** add tenant-aware worksheet rows and sparse cell-format records through additive RLS-protected migrations; preserve current single-sheet documents as the default worksheet. Validate a small formatting vocabulary and broadcast formatting changes with the same authorization and revision rules.
- **Undo/redo:** keep an operation history with before/after versions and apply inverse edits only when the expected current version still matches, so undo cannot silently erase a collaborator's intervening work.
- **Sorting and filtering:** implement as view transforms over stable cell coordinates; define header/range selection and shared-view semantics before exposing controls. Avoid physically moving cell records for a view-only sort.
- **Import/export:** use the existing secured file pipeline with size limits, malware scanning, tenant checks, and streaming. Select a supported spreadsheet format and dependency only after review; sanitize formula-like exported values and test round trips in isolated storage.

## Exact source inventory

- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261218010000_add_spreadsheet_change_notifications/migration.sql`
- `apps/api/src/messaging/realtime.gateway.ts`
- `apps/api/src/notifications/__tests__/policy.test.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/policy.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.postgres.test.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.service.test.ts`
- `apps/api/src/spreadsheets/spreadsheets.service.ts`
- `apps/web/components/notifications/notifications-workspace.tsx`
- `packages/contracts/src/notifications.ts`
- `Start-MotionexAI-O16.ps1`
- `scripts/check-o16-migration-readiness.cjs`
- `docs/M26_CHANGE_NOTIFICATIONS_REPORT.md`

The seven pre-existing `docs/images/*.png` deletions remain outside this implementation.
