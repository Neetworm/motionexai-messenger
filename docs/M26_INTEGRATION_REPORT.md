# M26 Integration Report

Date: 2026-12-16
Branch: `feature/m26-collaborative-spreadsheets`
Implementation base: `9a9aaf019dcaf95901c5244a50f433fad06a8601` (accepted handover checkpoint)

## Delivered

Module 26 is implemented as a native feature of the existing MotionexAI application. The NestJS API and additive PostgreSQL schema provide document lifecycle, owned/shared listings, a sparse 200 by 26 worksheet, versioned cells, owner/editor/viewer permissions, member search, atomic multi-member grants, notifications, audit records, and a durable outbox. Row-level security, tenant predicates, active membership checks, and the existing session context remain in use.

The reviewed spreadsheet presentation is integrated into the current authenticated workspace shell. The existing sidebar includes Spreadsheets; the library and editor render in the existing shell. Spreadsheet IDs are kept in component state, not browser history. Notification navigation uses an authorized snapshot read. The production adapter is bound to existing authentication and workspace context and disposes its realtime state when that context changes.

The reviewed frontend source archive was checksum-verified (`93CD90493929353C4DD1E46DB76D562D970D7A6AC3345EA044E8AE8C26AC50EA`); its 24-entry manifest was checked and only the six reviewed presentation files were imported. No mock data or fixture was imported.

Cell writes persist before acknowledgement, use operation IDs for idempotency, and reject stale cell versions. Realtime subscription performs an authorized snapshot reconciliation after initialization, reconnect, or revision gaps. Permission changes and revocations are rechecked under the tenant lock; suspended or revoked access removes active subscriptions. The web integration handles async subscription cleanup, conflict recovery, reconnect state, viewer drafts, unsaved-change navigation guards, and input limits.

No dependency was added. No environment file, credential, protected database, or existing migration was changed.

## Verification

- `pnpm typecheck`: passed for the monorepo.
- `pnpm test -- --reporter=dot`: 50 files passed, 7 skipped; 366 tests passed, 54 skipped. Skipped tests remain excluded from the pass count.
- Focused M26 isolated PostgreSQL and Socket.IO suite: 5 tests passed.
- Compiled API runtime smoke, using real application sessions and the isolated database: passed create, atomic sharing, role change, authorized snapshot/edit, stale-write conflict, viewer write denial, cross-tenant denial, and delete.
- API TypeScript build: passed.
- Web optimized production build: passed, including compilation, type checking, static generation, and build traces. Next.js emitted the repository's existing `react-hooks` ESLint plugin conflict warning; it did not block the build.
- Prisma schema validation: passed.
- Fresh isolated database: all 15 migrations applied and status up to date.
- Isolated upgrade database: migration 14 to 15 applied and status up to date.
- No manual browser/OIDC sign-in session was run. The compiled authenticated API and realtime tests used real `SessionService` tokens against the isolated databases.
- An earlier Nest-in-Vitest HTTP harness did not load production decorator metadata and failed in the harness. It was removed; the compiled API was then started with production bootstrap and the same isolated database, and the authenticated REST runtime smoke passed.

## Database boundary

M26 migration 15 was applied only to the two disposable databases created for this verification; both were removed after verification. The protected `.env` database was read-only during this assignment and was not migrated. Inspection found that its recorded migration level is 5 of 15, while accepted repository handover documentation says migration 14. This discrepancy is preserved for owner follow-up; no migration was applied to reconcile it.

## Contract and integration

Import public models and methods from `@motionexai/contracts`. Use `useSpreadsheetClient()` or `createSpreadsheetClient(config)` from `@/lib/spreadsheets-api`. The integrated presentation exports `SpreadsheetsWorkspace` and `WorkspaceProps` from `@/components/spreadsheets`. Exact signatures, REST routes, event payloads, error types, connection state, and delivery guarantees are documented in [M26_SPREADSHEETS_API.md](M26_SPREADSHEETS_API.md).

## Limitations

The first release supports text and numeric cell input only, a single 200 by 26 worksheet, and no formulas, formatting, charts, presence, public links, guest access, import/export, or multiple tabs. Outbox delivery is durable and server-side authorization is repeated before emit, but Socket.IO client delivery is best-effort and not acknowledged; duplicate events are possible after an emit/process interruption. An event already in flight before a revocation commits cannot be recalled. Snapshot resynchronization recovers persisted state after reconnect or a revision gap.

## Exact changed-file inventory from the accepted base

The seven pre-existing deleted image files under `docs/images/` are intentionally excluded. They remain unstaged and untouched.

- `apps/api/prisma/migrations/20261214010000_add_collaborative_spreadsheets/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/filters/all-exceptions.filter.ts`
- `apps/api/src/main.ts`
- `apps/api/src/messaging/realtime.gateway.ts`
- `apps/api/src/notifications/__tests__/policy.test.ts`
- `apps/api/src/notifications/notifications.service.ts`
- `apps/api/src/notifications/policy.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.postgres.test.ts`
- `apps/api/src/spreadsheets/__tests__/spreadsheets.service.test.ts`
- `apps/api/src/spreadsheets/policy.ts`
- `apps/api/src/spreadsheets/spreadsheets.controller.ts`
- `apps/api/src/spreadsheets/spreadsheets.module.ts`
- `apps/api/src/spreadsheets/spreadsheets.service.ts`
- `apps/web/components/notifications/notifications-workspace.tsx`
- `apps/web/components/shell/app-shell.tsx`
- `apps/web/components/spreadsheets/contract.ts`
- `apps/web/components/spreadsheets/grid.tsx`
- `apps/web/components/spreadsheets/index.tsx`
- `apps/web/components/spreadsheets/session.ts`
- `apps/web/components/spreadsheets/sharing.tsx`
- `apps/web/components/spreadsheets/sheets.module.css`
- `apps/web/lib/__tests__/shell-navigation.test.ts`
- `apps/web/lib/__tests__/spreadsheets-api.test.ts`
- `apps/web/lib/__tests__/spreadsheets-session.test.ts`
- `apps/web/lib/shell-navigation.ts`
- `apps/web/lib/spreadsheets-api.ts`
- `docs/M26_INTEGRATION_REPORT.md`
- `docs/M26_SPREADSHEETS_API.md`
- `docs/M26_SPREADSHEETS_HANDOVER.md`
- `packages/contracts/src/audit.ts`
- `packages/contracts/src/http.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/notifications.ts`
- `packages/contracts/src/spreadsheets.ts`
