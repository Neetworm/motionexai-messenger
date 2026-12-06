# O-08 Health Audit and Stabilization

## H-01 — Baseline and recoverability

- Repository: `E:\0.Enterprise_Comunication_SaaS\motionexai-messenger`, branch `main`, checkpoint `e3a5bda`.
- Before O-08 source edits, snapshot created at `C:\Users\garvi\AppData\Local\Temp\motionexai-o08-snapshot-20261206-214205.zip`. It contains 233 files and a SHA-256 manifest; all hashes verified and ZIP listing/extraction succeeded. No actual environment files, credentials, Git metadata, dependencies, build outputs, caches, keys, database files, or delivered archives were included. Environment templates were retained.
- The worktree already contained uncommitted O-04, R-024, F-01/F-02/F-03 changes and delivered ZIP inputs. Those were preserved. Initial modified/untracked/deleted inventory was recorded before edits; this audit does not claim a clean tree.
- H-01 baseline: 66 focused tests previously reported passing. Local application servers were stopped before this work. Browser host was unavailable (`cua.getState` failed), so no browser interaction is claimed.

## H-02 — Messaging, receipts, synchronization and sessions

- Real isolated PostgreSQL and Socket.IO suite: `node --env-file=apps/api/.env .o08-isolated-runner.cjs` (runner process-overrides both DB URLs to `motionexai_o04a_1796552107527` and sets `MOTIONEXAI_TEST_DATABASE`). Result: `messaging.postgres.test.ts`, **8/8 passed**. It uses the actual Prisma clients, migration/runtime roles, messaging services, HTTP controller/tenant guard, gateway, and independent Socket.IO clients. It verifies direct and General-channel messages; concurrent canonical conversation creation; cross-tenant row isolation and private conversation denial; conversation listing/unread HTTP responses; duplicate prevention and concurrent sequence allocation; atomic message/outbox writes and rollback; monotonic read/delivery cursors and unread counts; persisted two-client socket delivery; reconnect history/sync; multi-connection presence; stale workspace/revoked or suspended access; outbox retry recovery; forced RLS and runtime role/grant restrictions.
- Regression command: `node --env-file=apps/api/.env .o08-regression-runner.cjs`, with the same process-scoped isolated target. O-02/O-03 and auth/session suites: **81/81 passed** across six files.
- Corrections: Prisma interactive transaction wait/timeout raised to bounded values (10s/30s) after observed pool contention; cursor writes now use atomic `GREATEST` upserts; listing/unread suppress only expected authorization/not-found errors; stale or revoked session validation disconnects existing sockets.
- Full test safety: database integration suites now require explicit `MOTIONEXAI_TEST_DATABASE=motionexai_o04a_1796552107527` plus matching isolated `DATABASE_URL` and `DATABASE_MIGRATION_URL`. This prevents Prisma auto-loaded `.env` values from authorizing fixture writes by themselves.
- **Incident disclosed:** an initial unrestricted `pnpm.cmd test` auto-loaded `apps/api/.env` and attempted the new integration suite against original `motionexai`, which has no O-04 tables. The test stopped early after creating only its two O-08 organizations and three test identities plus dependent membership/session/General/audit fixtures. The exact fixture was cleaned up with scoped tenant-aware deletes. A read-only follow-up returned zero of those organization IDs, zero matching test users, zero matching sessions; isolated DB also returned zero O-08 organization fixtures. No O-04 migration was applied to `motionexai`; `motionexai_demo_o04` was not targeted. The test-safety gate was added before subsequent full tests.
- Reproduction evidence: actual HTTP conversation-list/unread calls returned 200; unauthorized direct retrieval returned 404; unauthenticated request returned 401. The harness uses actual controller/guard and domain services but does not boot the full Nest production module.

## H-03 — Navigation and frontend state

- Shell page selection now uses URL/history state for refresh and Back/Forward. It validates restored pages, resets state on workspace mismatch, strips page state at logout, and disables Back when no prior in-app navigation exists. Selected conversation/channel identifiers remain memory-only and backend authorization is still required.
- `pnpm.cmd exec vitest run apps/web/lib/__tests__/shell-navigation.test.ts apps/web/lib/__tests__/f01.test.ts apps/web/lib/messaging/__tests__/f02.test.ts`: **35/35 passed**. Web workspace typecheck passed. Full monorepo typecheck also passed.
- Browser Back/Forward, refresh, login/logout and cross-workspace flows remain **unverified in a browser** because the computer-use browser host was unavailable. No browser test is claimed.

## H-04 — Authorization, persistence and product scope

- O-02/O-03/auth/session regressions passed **81/81** on isolated PostgreSQL, covering tenant-scoped organization and membership operations, private/scoped channel authorization, archived-channel restrictions, suspended/revoked state, role and manager scope rules, composite foreign keys, and RLS.
- Messaging acceptance also verified forced RLS and runtime role restrictions. Isolated DB identity was `motionexai_o04a_1796552107527`; migration identity `motionexai_migrator`; runtime role `motionexai_app` was non-superuser and lacked BYPASSRLS. No destructive test was run against the original or demo DB.
- Product coverage from repository inspection and executed suites:
  - **Implemented and covered in this audit:** application sessions/workspace security, O-02 member/invitation authorization regressions, O-03 departments/teams/channels policy regressions, O-04 durable messaging/history/sync/idempotency/receipts/unread/presence/outbox, F-01/F-02 messaging UI tests, navigation state unit tests.
  - **Implemented but browser/manual acceptance remains:** login and silent-renewal flows, workspace switching, responsive interaction, browser history behavior. Session/workspace server regressions passed; browser behavior was not observed.
  - **Preview only:** F-03's six additional product screens; they are not represented as completed functionality.
  - **Not established by this audit as implemented:** secure file sharing/malware scan, permission-aware search, browser notifications, IP restrictions, backup/recovery and production deployment/monitoring. The worker app currently provides only its existing heartbeat; there is no separately verified worker-driven outbox queue. These remain product/release gaps, not test failures.
- Existing local infrastructure was previously observed healthy (PostgreSQL, Redis, Keycloak, MinIO and ClamAV containers). No infrastructure services were left running by this audit.

## H-05 — Build, full tests and limitations

- `pnpm.cmd typecheck`: **PASS**; seven shared package builds and eleven workspace typechecks completed.
- `pnpm.cmd --filter @motionexai/api build`: **PASS**.
- Prisma schema validation/generation and API production build passed earlier in this audit session. A compiled API was started with an isolated DB override, connected successfully, mapped routes and returned a healthy `/v1/health`; it was stopped afterward. Ports 3000/3001 were confirmed stopped at completion of the initial H-02 run.
- `pnpm.cmd test` after the test-safety gate: **123 passed, 95 skipped, 1 failed** (17 files passed, 8 skipped, 1 failed). All DB suites skipped because the command did not opt into the isolated DB. The sole failure is the pre-existing outdated OIDC expectation in `packages/auth-client/src/__tests__/oidc.test.ts:21`: test expects `/realms/master/protocol/oauth2/auth`, implementation correctly emits Keycloak `/realms/master/protocol/openid-connect/auth`. No unrelated auth contract was changed.
- A prior successful production Next build reported a non-blocking ESLint `react-hooks` plugin conflict. It completed compilation and static page generation; this known tooling conflict remains deferred.
- Automated browser checks were unavailable. No broad claims of complete production readiness are made. Active and demo application data are retained; no migrations, commits, pushes, or O-05 work were performed.

## O-08 source file inventory

- Database transaction handling and safe test gating: `apps/api/src/database/prisma.service.ts`, `apps/api/src/database/test-database.ts`, `apps/api/src/database/__tests__/test-database.test.ts`, `apps/api/src/database/__tests__/tenant-isolation.test.ts`.
- Guarded DB test suites: `apps/api/src/auth/__tests__/auth.service.test.ts`, `identity.service.test.ts`, `o02.integration.test.ts`, `o03.integration.test.ts`, `session.service.test.ts`, `tenant-guard.test.ts`, `workspace.service.test.ts`.
- Messaging corrections/acceptance: `apps/api/src/messaging/messaging.service.ts`, `apps/api/src/messaging/realtime.gateway.ts`, `apps/api/src/messaging/__tests__/messaging.postgres.test.ts`.
- Frontend history behavior: `apps/web/components/shell/app-shell.tsx`, `apps/web/lib/shell-navigation.ts`, `apps/web/lib/__tests__/shell-navigation.test.ts`.
- Audit record: `docs/O08_HEALTH_AUDIT.md`.

## O-08R — Targeted stabilization closure

### R-041 — Database execution safety — corrected

- Root cause: the former synchronous gate trusted environment URL text and a fixed database name; it did not prove where PostgreSQL had routed the actual runtime and cleanup connections. That gap contributed to the previously disclosed accidental fixture creation in original `motionexai`.
- `test-database.ts` now requires explicit `MOTIONEXAI_TEST_DATABASE` opt-in, permits only uniquely suffixed `motionexai_o04a_*` or `motionexai_test_*` targets, rejects `motionexai` and `motionexai_demo_o04`, validates matching PostgreSQL server/database URL targets and expected URL roles, then queries `current_database()`, `current_user`, and live role flags before fixtures and cleanup. Runtime must be `motionexai_app` without superuser, BYPASSRLS, CREATEROLE, or CREATEDB; migration must be `motionexai_migrator`, non-superuser and without BYPASSRLS. The preflight is centralized and invoked by the DB-backed suites before setup and cleanup; actual cleanup connections are checked before use.
- Focused tests use mock PostgreSQL identities for wrong database and overprivileged roles; no original or demo DB connection was made for rejection testing. Real preflight passed in the isolated O-08, O-02 and O-03 suites. The prior incident record says cleanup used exact fixture tenant/user/session IDs and tenant-scoped deletes for related membership, channel and audit rows; read-only checks at closure of O-08 reported zero matching organization IDs, users, or sessions. Those checks did not independently count every related table afterward. O-08R made no further connection or write to original/demo databases, so that table-by-table historical cleanup was not repeated.

### R-042 — Outbox recipient delivery failure — corrected

- Root cause: the dispatcher swallowed every per-recipient exception and then marked the outbox row processed, treating transient Prisma/infrastructure errors like stale authorization.
- Expected invalid/stale sessions, denied memberships and inaccessible conversations are skipped. Other recipient lookup failures leave the event pending. Outbox reads and processed markers use short tenant transactions; recipient authorization/message reads and socket emits occur outside those transactions. Recipient checks run in bounded batches of four. Retried `message:created` events carry the same event/message IDs and the frontend reconciles via persisted REST sync, preventing duplicate visible messages. Offline users recover through REST synchronization.
- Real failure injection at `getMessage` confirmed the row stayed unprocessed with no emission after the transient error; retry delivered once and marked it processed. The existing outer-transaction retry case also passed.

### R-044 — Transaction contention and receipt acknowledgment — corrected

- Root cause: outbox delivery nested a second tenant transaction under an open poll transaction, kept the transaction open during socket work, and validated recipients sequentially; receipt acknowledgments waited for recipient broadcasts despite the cursor already being durable.
- Poll transactions now close before recipient authorization and socket emits. Recipient checks use bounded concurrency. Receipt acknowledgment is sent after the monotonic cursor transaction commits and before recipient revalidation/broadcast, which is asynchronous and rechecks session, active membership and conversation authorization. Existing bounded Prisma wait/timeout values remain 10s/30s; no global timeout was increased.
- The PostgreSQL suite gated recipient revalidation to prove a durable receipt ACK returns before broadcast checks finish. Concurrent sends, read/delivery writes and outbox dispatch passed; sequence allocation remained contiguous and all new outbox rows were processed. The full two-client receipt/send path passed.

### R-046 — Direct participant identification — corrected

- Frontend now derives a direct peer only from backend `participantMembershipIds`, the verified current membership ID, and an active same-workspace `MemberProfile`. History senders and locally selected employee IDs no longer serve as peer identity. Titles use the active counterpart’s display name or `Unavailable participant`; composing, presence and receipt mapping require that verified active peer. Suspended/missing counterparts remain non-composable and do not receive presence/receipt attribution.
- F-02 tests cover empty history, outgoing-only history, malformed participant lists, suspended peers, direct authorization mapping, titles and composer restrictions. Backend access remains authoritative for each request.
- Removed the stale F-02 500-response conversation-list recovery fallback after the actual PostgreSQL-backed REST listing returned HTTP 200; future list errors now surface instead of being masked with an unread-ID reconstruction.

### R-043 — Selected resource restoration — corrected

- Shell browser-history state now carries only a selected channel or conversation UUID together with the page, tenant, and back stack. Refresh and Back/Forward restore the page and resource. Message contents, credentials and tokens are not stored. Restored conversations are fetched through the existing authorized GET; restored channels must still exist in the refreshed authorized workspace channel list. Denial/removal clears selection and falls back safely. Workspace mismatch and logout clear selection.
- History writes merge shell state into existing `history.state`, preserving Next.js-owned router fields. Selection updates replace the current history entry, while normal page navigation continues to push entries.
- Unit cases verify tenant/page binding, invalid resource rejection and preservation of Next.js state. Browser refresh, Back/Forward, revoked-resource and workspace-switch acceptance remain manual requirements; browser automation was deliberately not retried per assignment.

### R-045 — OIDC expectation — corrected

- The implementation uses Keycloak’s `/protocol/openid-connect/auth` path. Updated the stale test expectation only; the functioning authentication endpoint was not changed. OIDC client tests pass.

### O-08R verification results

- `pnpm.cmd exec vitest run apps/api/src/database/__tests__/test-database.test.ts apps/web/lib/__tests__/shell-navigation.test.ts apps/web/lib/messaging/__tests__/f02.test.ts packages/auth-client/src/__tests__/oidc.test.ts`: 4 files, **40 passed** (1.93s). F-01's 13 tests also passed in the final full run.
- Isolated O-02/O-03: `node --env-file=apps/api/.env .o08r-regression-runner.cjs` with both connection URLs process-overridden to `motionexai_o04a_1796552107527`: 2 files, **34 passed** (17.20s). Live preflight ran before fixtures and cleanup.
- Isolated PostgreSQL/Socket.IO: `node --env-file=apps/api/.env .o08r-messaging-runner.cjs`, same process-only DB override: 1 file, **8 passed** (20.91s), including per-recipient and outer transaction retry, concurrent message/receipt/outbox work and receipt ACK timing.
- `pnpm.cmd typecheck`: **PASS**, seven shared package builds and eleven workspace typechecks. First attempt found only a test assertion narrowing issue (`never[]`); changed it to a length assertion and the integrated rerun passed.
- `pnpm.cmd --filter @motionexai/api build`: **PASS**.
- Final `pnpm.cmd test` without database opt-in: **18 files passed, 8 skipped; 137 passed, 95 skipped, 0 failed** (10.19s). DB fixture suites were skipped because no explicit isolated target was provided; their focused database suites were run separately above.
- Approximate stage durations: focused unit 2s; O-02/O-03 database 17s; O-08 PostgreSQL/Socket.IO 21s; successful integrated typecheck 34s; API build 14s; final full suite 10s. The initial typecheck found one test-only narrowing issue; correction and successful rerun added about 34s.

### O-08R changed paths

- Database identity gate and test suites: `apps/api/src/database/test-database.ts`, `apps/api/src/database/__tests__/test-database.test.ts`, `apps/api/src/database/__tests__/tenant-isolation.test.ts`, `apps/api/src/auth/__tests__/auth.service.test.ts`, `identity.service.test.ts`, `o02.integration.test.ts`, `o03.integration.test.ts`, `session.service.test.ts`, `tenant-guard.test.ts`, `workspace.service.test.ts`.
- Messaging delivery/receipt behavior: `apps/api/src/messaging/messaging.service.ts`, `apps/api/src/messaging/messaging.controller.ts`, `apps/api/src/messaging/realtime.gateway.ts`, `apps/api/src/messaging/__tests__/messaging.postgres.test.ts`.
- Frontend contracts/state: `apps/web/components/shell/app-shell.tsx`, `apps/web/lib/shell-navigation.ts`, `apps/web/lib/__tests__/shell-navigation.test.ts`, `apps/web/components/messaging/messaging-workspace.tsx`, `apps/web/lib/messaging/api.ts`, `apps/web/lib/messaging/model.ts`, `apps/web/lib/messaging/store.ts`, `apps/web/lib/messaging/__tests__/f02.test.ts`.
- OIDC test: `packages/auth-client/src/__tests__/oidc.test.ts`.
- Report: `docs/O08_HEALTH_AUDIT.md`.

No migrations, active/demo database changes, commits, pushes, deployments or O-05/O-09 integrations were performed. No app server was started during O-08R. Manual browser acceptance listed above remains outstanding.
