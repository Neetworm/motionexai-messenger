# M26 Collaborative Spreadsheets handover

## Implemented

M26 is integrated into the existing NestJS/PostgreSQL application and the existing authenticated Next.js workspace context. The API supports spreadsheet create/list/read/rename/delete, a sparse 200 × 26 grid, owner/editor/viewer grants, active-member search, atomic multi-member sharing, audit records, persistent sharing notifications, cell version conflicts, exact idempotent retries, and an authorized Socket.IO outbox feed.

The migration is the fifteenth additive migration: `20261214010000_add_collaborative_spreadsheets`. It adds tenant-scoped documents, collaborators, sparse versioned cells, edit-operation records, realtime outbox rows, notification preference/target fields, composite foreign keys, checks, indexes, and ENABLE/FORCE RLS policies. It was applied and verified on the disposable `motionexai_test_m26_a8f07b6f` database. The accepted demo database was not a migration target; the repository `.env` was not changed.

The production adapter and shared contract are documented in [M26_SPREADSHEETS_API.md](M26_SPREADSHEETS_API.md). Import contracts from `@motionexai/contracts`; import the workspace-bound client or hook from `@/lib/spreadsheets-api` (`createSpreadsheetClient`, `MotionexSpreadsheetClient`, `useSpreadsheetClient`). The hook disposes subscriptions and clears cached revisions when the authenticated user or workspace changes.

## Verification

- Monorepo `pnpm typecheck`: passed after the adapter recovery test was added.
- Full `pnpm test` regression suite, using the isolated PostgreSQL target: 48 files and 359 tests passed; 7 files and 54 tests were skipped by existing environment-specific gates.
- M26 PostgreSQL integration: 4 tests passed, covering forced RLS, sharing/listing/notifications, concurrent independent cells, stale same-cell conflicts, clears/version retention, idempotency, cross-tenant and suspended-member denial, sole-owner protection, unauthorized subscriptions, and active-session revocation.
- Spreadsheet adapter recovery test: 1 test passed for initial snapshot reconciliation, revision-gap recovery, reconnect reconciliation, and unsubscribe cleanup.
- API production TypeScript build: passed.
- Web optimized production build: passed. Next.js reported the existing `react-hooks` ESLint plugin conflict; it did not block the build and is a pre-existing deferred repository issue.
- Prisma `migrate status` on the isolated target: 15 migrations found; schema up to date.

The PostgreSQL and Socket.IO checks exercised actual database transactions, RLS and live event delivery. The adapter recovery test exercised its reconnect and snapshot logic with a controlled socket; no browser UI session was run. Skipped regression tests are not counted as passing.

## Frontend integration

The API and adapter are ready for the independent presentation components under `apps/web/components/spreadsheets/`. Use `useSpreadsheetClient()` inside the existing authenticated workspace UI and render a Sheets/Spreadsheets entry only when those components are integrated. No mock data or placeholder navigation was added. The existing shell, sidebar and routes remain unchanged for the reviewed integration stage.

Presence, formulas, formatting, multiple worksheets, public links, guest access and import/export are not implemented. Realtime publication is durable in the PostgreSQL outbox and authorized before each server emit, but Socket.IO client delivery is best-effort: a process interruption after emit and before marking can produce a duplicate, and reconnect/revision-gap recovery relies on an authorized snapshot. A cell event already emitted before a revocation transaction commits cannot be recalled from the network; no cell event is emitted after that transaction commits, and the revoked socket is then removed from the room.

## Changed-file inventory

- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261214010000_add_collaborative_spreadsheets/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/filters/all-exceptions.filter.ts`
- `apps/api/src/main.ts`
- `apps/api/src/messaging/realtime.gateway.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/policy.ts`
- `apps/api/src/notifications/__tests__/policy.test.ts`
- `apps/api/src/spreadsheets/spreadsheets.controller.ts`
- `apps/api/src/spreadsheets/spreadsheets.module.ts`
- `apps/api/src/spreadsheets/spreadsheets.service.ts`
- `apps/api/src/spreadsheets/policy.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.service.test.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.postgres.test.ts`
- `apps/web/components/notifications/notifications-workspace.tsx`
- `apps/web/lib/spreadsheets-api.ts`
- `apps/web/lib/__tests__/spreadsheets-api.test.ts`
- `packages/contracts/src/audit.ts`
- `packages/contracts/src/http.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/notifications.ts`
- `packages/contracts/src/spreadsheets.ts`
- `docs/M26_SPREADSHEETS_API.md`
- `docs/M26_SPREADSHEETS_HANDOVER.md`

Seven deleted files under `docs/images/` were already present in the user’s working tree and remain unstaged and untouched.
