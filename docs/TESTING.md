# Testing and verification

## Commands

Run from the repository root:

```powershell
pnpm check-env
pnpm typecheck
pnpm test
pnpm build
```

The root typecheck builds shared packages before checking workspaces. The root build builds all shared packages and applications. For the frontend only:

```powershell
pnpm --filter @motionexai/web typecheck
pnpm exec vitest run apps/web
pnpm --filter @motionexai/web build
```

Run the production web build only when the active web process is stopped or directed to a separate output directory. `NEXT_PUBLIC_*` values are compiled into the build.

## Database test safety

Before any database-backed test or migration, inspect its script and use the centralized `assertIsolatedTestDatabase()` guard. The guard must verify the actual database identity and the restricted `motionexai_app` and `motionexai_migrator` roles before fixtures or schema changes. Do not use any demonstration database for fixtures, tests, migration rehearsal, or reset operations. Fresh/upgrade migration checks use separately named disposable databases.

## Latest accepted verification record

The O-14R integration verification recorded:

- 70 passed and 1 skipped across PostgreSQL notification, messaging, announcement/task, membership, organizational lifecycle, and conditional-access batches; zero failed assertions.
- 1 additional passed standalone R-087 diagnostic, 5 additional passed checks including the frontend navigation run, and 29 passed UI integration tests.
- Fresh-install and migration-13-to-14 upgrade verification passed on isolated PostgreSQL databases. The demonstration migration ledger was inspected read-only during that verification.
- Monorepo typecheck and production build passed. Next.js emitted the pre-existing `react-hooks` ESLint plugin conflict warning; it did not fail the build.
- The accepted local pilot was owner-confirmed for sign-in and existing workspace/data retention after controlled promotion.

These are prior recorded results, not results of every future source change. The final repository handover report records the cleanup task's own commands and outcomes. No database or migration operation is needed for documentation cleanup.

## Performance notes

The O-14R synthetic PostgreSQL sample preserved exact authorized unread counts. At 100 and 2,000 notification rows, list p50 was about 231 ms and 436 ms; unread SQL p50 was 5 ms and 166 ms. The returned page stayed bounded to 50 candidates/resource checks. Larger-history unread latency remains a scaling consideration; do not silently truncate history or weaken authorization.
