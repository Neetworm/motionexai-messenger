# MotionexAI Messenger — Test Report

- **Last updated:** 2026-12-05
- **Milestone:** M3 — Keycloak/OIDC authentication + membership-based tenant guard (builds on M2 database foundation)
- **Environment used for verification (authoring environment):** Node.js v20.20.2, Linux sandbox (pnpm 9.15.4 via `npx`), Prisma 6.19.3, and a **local PostgreSQL 17** instance installed in the sandbox to execute the RLS isolation tests against a real database. Shared packages were built (`pnpm -r --filter "./packages/*" build`) before running the suite, because Vitest resolves the workspace packages through their built `dist/` output.
- **Target environment (developer's machine):** Windows 10/11 + Docker Desktop, running **PostgreSQL 16** from `infra/docker/docker-compose.yml`. The owner executed the M2 RLS isolation tests and migration against this **PostgreSQL 16** target and confirmed them (30 tests passed, including all 8 RLS). LMArena additionally ran the same suite against **PostgreSQL 17** in the authoring environment (34 tests passed). Row Level Security semantics are identical across PostgreSQL 16 and 17; both runs are recorded separately below.
- **Docker verification split:** In the **authoring environment**, Docker is unavailable, so no Compose container was started and no live service connectivity was tested here — only static validation of the Compose YAML and `init.sh` was performed. **Docker container startup and live health must be verified by the developer on their Windows machine** and are marked **Not verified** below until then.
- **Electron:** the desktop shell could not be launched headlessly in the authoring environment; its TypeScript build was verified instead.

## Status legend

| Label | Meaning |
|---|---|
| **Passed verification** | Executed in the available environment and succeeded |
| **Failed verification** | Executed and failed |
| **Not yet executed** | Not run |

## Summary

The monorepo foundation was built and verified. All package unit tests pass, the whole monorepo type-checks, lint is clean, all packages and applications build, and the API, worker, and web dev server were smoke-tested and respond correctly. The **product acceptance tests AT-01 to AT-10 remain Not yet executed** — they verify feature behavior (tenancy, messaging, meetings, etc.) that is not implemented yet.

## Foundation verification (executed)

| Check | Command | Result | Status |
|---|---|---|---|
| Install dependencies | `pnpm install` | 623 packages resolved and installed across 12 workspace projects | Passed verification |
| Build shared packages | `pnpm -r --filter "./packages/*" build` | All 7 packages compiled to CommonJS `dist/` | Passed verification |
| Unit tests | `pnpm test` (Vitest) | Owner-local **PostgreSQL 16** (M2): **30 tests passed** (including 8 RLS). LMArena **PostgreSQL 17** (M2): **34 tests passed** (including 8 RLS). LMArena **PostgreSQL 17** (M3, current): **64 tests passed** — adds 28 M3 authentication/tenant-guard tests and 2 config tests. Without `DATABASE_URL`: the database suite is skipped → **26 passed, 8 skipped** (LMArena). The 8 RLS tests pass in every DB-backed run (see M2 section) | Passed verification |
| Lint | `pnpm lint` (ESLint) | No errors (one benign React-version-detect warning) | Passed verification |
| Type check | `pnpm typecheck` | All 12 workspace projects type-check clean | Passed verification |
| Full build | `pnpm build` | All packages + `apps/{web,api,desktop,worker}` build | Passed verification |
| API smoke test | `tsx src/main.ts` + `curl /v1/health` | Returns `{"status":"ok",...}`; unknown route returns standard error shape with `requestId` | Passed verification |
| Worker smoke test | `tsx src/main.ts` | Starts, logs heartbeats at configured interval, stops cleanly | Passed verification |
| Web dev server smoke test | `next dev` + `curl /` | Ready in ~1.4s, serves the home page | Passed verification |
| Desktop TypeScript build | `tsc -p tsconfig.json` | `dist/main` + `dist/preload` compiled | Passed verification |
| Electron launch (GUI) | `electron .` | **Not run** — requires a display; not available in the headless verification environment | Not yet executed |

## Unit test breakdown (Vitest)

| Test file | Tests | Status |
|---|---|---|
| `packages/contracts/src/__tests__/contracts.test.ts` | 4 | Passed verification |
| `packages/config/src/__tests__/config.test.ts` | 9 | Passed verification |
| `packages/ui/src/__tests__/utils.test.ts` | 3 | Passed verification |
| `packages/auth-client/src/__tests__/oidc.test.ts` | 4 | Passed verification |
| `packages/api-client/src/__tests__/client.test.ts` | 2 | Passed verification |
| `packages/realtime-client/src/__tests__/client.test.ts` | 2 | Passed verification |
| `packages/meeting-client/src/__tests__/client.test.ts` | 2 | Passed verification |
| `apps/api/src/database/__tests__/tenant-isolation.test.ts` | 8 | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| `apps/api/src/auth/__tests__/token-validator.test.ts` | 7 | Passed verification (PostgreSQL 17 LMArena; real JWKS server) |
| `apps/api/src/auth/__tests__/session-token.test.ts` | 6 | Passed verification (PostgreSQL 17 LMArena) |
| `apps/api/src/auth/__tests__/tenant-guard.test.ts` | 7 | Passed verification (PostgreSQL 17 LMArena; real RLS) |
| `apps/api/src/auth/__tests__/auth.service.test.ts` | 8 | Passed verification (PostgreSQL 17 LMArena; real RLS) |
| **Total (LMArena PostgreSQL 17, M3 current)** | **64** | **Passed verification** |
| **Total (LMArena PostgreSQL 17, M2)** | **34** | **Passed verification** (superseded by the M3 total above) |
| **Total (owner-local PostgreSQL 16, M2)** | **30** | **Passed verification** — the owner-local shared-package suite has 22 non-RLS tests (4 fewer than LMArena's 26 at M2); the 8 RLS tests are identical in both. The owner-local M2 run predates the M3 tests. |

## Database foundation verification (M2)

Executed against a **real local PostgreSQL 17** database in the **authoring
environment** with Row Level Security enabled. These are the 8 tenant-isolation
cases from ARCHITECTURE.md §D.10, run with the **runtime** role
(`motionexai_app`, non-superuser, no `BYPASSRLS`, not the table owner) against
the RLS-protected `memberships` table. The policies are real — no mocks.

> **Environment and evidence for these 8 results:** they were executed against
> **PostgreSQL 17** running locally in the authoring sandbox (not the PostgreSQL
> 16 Docker target). The suite connects as the runtime role with `DATABASE_URL`
> set and the migration applied as the migration-owner. These results are
> marked **Passed verification** for that PostgreSQL 17 authoring run only; the
> developer should re-run the same suite against the Docker **PostgreSQL 16**
> target to confirm there (RLS semantics are identical, but the target run is a
> separate confirmation).

> **Skip behavior:** the database suite is skipped when `DATABASE_URL` is not
> set. The test file guards with `describe.skipIf(!hasDatabase)` and logs:
> `[tenant-isolation] DATABASE_URL not set — skipping PostgreSQL RLS isolation
> tests.` In that state the run reports **7 files passed, 1 file skipped** and
> **26 tests passed, 8 tests skipped**. The 8 RLS tests are therefore only
> **passed** when `DATABASE_URL` points at a reachable database with the
> migration applied — they are never counted as passed when skipped.

> **Migration execution evidence (LMArena, PostgreSQL 17):** `prisma migrate
> deploy` was executed against the local PostgreSQL 17 as the migration-owner
> (`motionexai_migrator`) and applied the `init_tenant_foundation` migration
> successfully. Direct PostgreSQL inspection confirmed: `memberships` has
> `relrowsecurity = true` and `relforcerowsecurity = true`; the
> `memberships_tenant_isolation` policy is present; the `public` schema owner is
> `motionexai_migrator`; and the runtime role holds `SELECT/INSERT` on
> `organizations`/`users` and `SELECT/INSERT/UPDATE/DELETE` on `memberships`.
> The owner-local **PostgreSQL 16** migration execution was also completed
> successfully (migrations applied, same schema/role/grant state confirmed); both
> runs are recorded separately in the environment evidence table below.

| # | Case | What it verifies | Status |
|---|---|---|---|
| 1 | Own-tenant read A | Tenant A context sees only tenant A rows | Passed verification |
| 2 | Own-tenant read B | Tenant B context sees only tenant B rows | Passed verification |
| 3 | Cross-tenant read rejected | Tenant A context cannot read a tenant B row | Passed verification |
| 4 | Cross-tenant update rejected | Tenant A context cannot update a tenant B row; the update is rejected **and** tenant B's row is re-read to confirm its `role` is unchanged | Passed verification |
| 5 | Cross-tenant delete rejected | Tenant A context cannot delete a tenant B row; the delete is rejected **and** tenant B's row is re-read to confirm it still exists | Passed verification |
| 6 | No context returns nothing | Context-less read fails closed (0 rows) | Passed verification |
| 7 | No context leak between transactions | Tenant context is transaction-scoped, not session-scoped | Passed verification |
| 8 | Runtime role cannot bypass RLS | Role is non-superuser, no BYPASSRLS, non-owner; raw scan returns 0 rows | Passed verification |

**Connection separation (Prisma 6.x, this correction).** The Prisma datasource
now wires two distinct URLs in `apps/api/prisma/schema.prisma`: `url =
env("DATABASE_URL")` (Prisma Client runtime → `motionexai_app`) and
`directUrl = env("DATABASE_MIGRATION_URL")` (Prisma CLI migration commands →
`motionexai_migrator`). `directUrl` is a Prisma 6.x field (removed in Prisma 7);
the pinned Prisma 6.19.3 supports it. The runtime `PrismaService` is never
initialized with migration credentials, and the `ConfigService` reads
`DATABASE_URL` only — migration credentials are never exposed to the application
runtime. This wiring was validated with `prisma validate`, `prisma generate`, and
`prisma migrate deploy` (passed on PostgreSQL 17 and PostgreSQL 16).

**Environment evidence summary (kept separate — never merged into one claim):**

| Evidence | Environment | Status |
|---|---|---|
| Static validation (`prisma validate`, `prisma generate`, typechecks, `bash -n init.sh`, Compose YAML) | LMArena authoring | Passed verification |
| Migration execution (`prisma migrate deploy`) | LMArena **PostgreSQL 17** | Passed verification |
| 8 RLS isolation tests | LMArena **PostgreSQL 17** | Passed verification (34 tests total) |
| `pnpm lint` | Owner-local **PostgreSQL 16** (Docker) | Passed verification |
| Prisma validate + generate | Owner-local **PostgreSQL 16** (Docker) | Passed verification |
| Migration execution (`prisma migrate deploy`) | Owner-local **PostgreSQL 16** (Docker) | Passed verification |
| 8 RLS isolation tests | Owner-local **PostgreSQL 16** (Docker) | Passed verification (30 tests total) |
| Fresh-volume `init.sh` execution (role creation + `ALTER SCHEMA public OWNER`) | Fresh Docker `pg_data` volume | **Not yet executed** (statically validated only) |

> **Owner-local PostgreSQL 16 verification (authoritative local result).** The
> owner executed the final local verification against the Docker **PostgreSQL 16**
> target: `pnpm lint` passed; direct PostgreSQL inspection confirmed
> `memberships` has `relrowsecurity = true` and `relforcerowsecurity = true`
> with table owner `motionexai_migrator`; `motionexai_app` has
> `rolsuper = false`, `rolbypassrls = false`; `motionexai_migrator` has
> `rolsuper = false`, `rolbypassrls = false`; Prisma validate/generate passed;
> migrations applied successfully; and the full suite passed with **30 tests,
> including all 8 PostgreSQL tenant-isolation tests**. The 4-test difference
> versus the LMArena PostgreSQL 17 run (34) is in the shared-package unit tests;
> the 8 RLS isolation tests pass in both environments.

**Verified state vs. fresh-volume initialization.** The verification above was
performed against an **existing, manually-provisioned local PostgreSQL 17**
database: its roles, schema ownership (`public` schema owner = `motionexai_migrator`),
and applied migration were established out-of-band before the tests ran. This
reflects the **verified existing-state** path. The **fresh-volume** path is
different and was **not executed** here (Docker unavailable in the authoring
environment): on a brand-new `pg_data` volume, `infra/docker/postgres/init.sh`
creates the roles and runs `ALTER SCHEMA public OWNER TO "motionexai_migrator"`
**before** any migration, so `prisma migrate deploy` (as the migration-owner)
creates and owns the tables from the start. `init.sh` is designed to run once,
on first initialization only, and does **not** rerun against existing volumes.
The fresh-volume path is specified and statically validated (`bash -n` passed)
but must be confirmed by the developer on a fresh Docker volume before relying
on it.

**Database state verified directly:** `memberships` has `relrowsecurity = true`
and `relforcerowsecurity = true`; the `memberships_tenant_isolation` policy is
`tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`; the
runtime role holds `SELECT/INSERT/UPDATE/DELETE` on `memberships` and owns no
tables; both application roles are non-superuser with `rolbypassrls = false`.

**Defect found and fixed during verification:** Prisma's connection pool leaves
`app.tenant_id` as an **empty string** (not NULL) after a transaction-local
`set_config(…, true)`. The original policy `current_setting(...)::uuid` raised
`invalid input syntax for type uuid: ""` on context-less (fail-closed) queries.
Fixed by normalizing with `NULLIF(current_setting(...), '')::uuid`, which treats
both NULL and empty string as "no context" and remains fail-closed. The tenant
UUID itself never leaks (it is transaction-scoped and resets to empty, never to a
prior tenant's id).

**Commands used (authoring environment, from repo root):**

```
# Shared packages must be built first — Vitest resolves workspace deps via dist/
pnpm -r --filter "./packages/*" build

# Apply migrations as the migration-owner (never at request time)
$env:DATABASE_MIGRATION_URL="postgresql://motionexai_migrator:migrator_dev_pw@localhost:5432/motionexai"
pnpm --filter @motionexai/api prisma:migrate

# Run the full suite as the runtime role (owner-local PostgreSQL 16: 30 tests incl. the 8 RLS cases;
# LMArena PostgreSQL 17: 34 tests incl. the 8 RLS cases)
$env:DATABASE_URL="postgresql://motionexai_app:motionexai_app_dev@localhost:5432/motionexai"
pnpm test
```

On the developer's machine, the same commands run against the Docker
**PostgreSQL 16** target after `docker compose up -d postgres` (and the
migration applied). Omitting `DATABASE_URL` skips the 8 RLS tests
(26 passed, 8 skipped) as described above.

## Authentication foundation verification (M3)

Executed against a **real local PostgreSQL 17** database in the **authoring
environment** with Row Level Security enabled. M3 implements Keycloak/OIDC
authentication and the membership-based tenant guard. The Keycloak token
validator is tested against a **real in-process JWKS server** (real RSA key
pair, real RS256 tokens — no mocked crypto); the session, identity,
membership and tenant-guard flows are tested against the **real database and
RLS** (no mocked isolation).

**Session table migration.** M3 adds a global `sessions` table (migration
`20261205010000_add_auth_sessions`). It is a **global identity table, not
tenant-RLS-protected**: a session exists before and independent of any tenant
context. The runtime role holds `SELECT/INSERT/UPDATE` (no `DELETE`); the
schema-migration-owner owns it. Revocation sets `revoked_at` and is
authoritative, taking effect immediately independent of Keycloak token expiry
(ADR-004).

| # | Area | What it verifies | Status |
|---|---|---|---|
| 1 | Token validation | A well-formed RS256 token verifies against the JWKS and yields the Keycloak claims | Passed verification |
| 2 | Token validation | Wrong audience, wrong issuer, expired, malformed, empty, and wrong-key tokens are all rejected | Passed verification |
| 3 | Session tokens | HS256 session tokens sign/verify with the correct claims; tampered, wrong-secret, expired and empty tokens are rejected | Passed verification |
| 4 | Session lifecycle | A session is issued, validated, and revoked; a revoked session is rejected on re-validation | Passed verification |
| 5 | Identity resolution | A validated OIDC token resolves/creates the global `User` mirror from the Keycloak `sub` (first-login creation) | Passed verification |
| 6 | Tenant-context establishment | The guard establishes tenant context when the session holds an active membership | Passed verification |
| 7 | Membership verification | The guard verifies an active membership under RLS (real policy, not mocked) | Passed verification |
| 8 | Cross-tenant denial | A session bound to a tenant where the identity has no membership is denied (403) | Passed verification |
| 9 | Missing tenant | A session with no tenant selected is denied (401) for tenant-scoped endpoints | Passed verification |
| 10 | Invalid/revoked session | Garbage tokens, missing tokens, and revoked sessions are denied (401) | Passed verification |
| 11 | Inactive membership | A session whose membership is revoked/suspended is denied (403) | Passed verification |
| 12 | Tenant switch | Switching to a tenant with an active membership succeeds and re-issues the tenant-bound token | Passed verification |
| 13 | Tenant switch denial | Switching to a tenant with no membership, or to a suspended tenant, is denied (403) | Passed verification |
| 14 | Logout | Logout revokes the session so it can no longer be used | Passed verification |

**Live API smoke test (M3).** The API was booted with the AuthModule wired and
the routes mapped: `GET /v1/health` → 200; `GET /v1/auth/session` with no
token → 401 `UNAUTHENTICATED`; `GET /v1/me` with no token → 401; `GET /v1/me`
with a garbage token → 401 `UNAUTHENTICATED` ("Invalid or expired session");
`POST /v1/tenants/switch` with no token → 401. All denials return the standard
`ApiErrorBody` shape with a `requestId` and no data leakage.

**Commands used (authoring environment, from repo root):**

```
# Shared packages must be built first — Vitest resolves workspace deps via dist/
pnpm -r --filter "./packages/*" build

# M3 adds the sessions migration (applied as the migration-owner)
$env:DATABASE_MIGRATION_URL="postgresql://motionexai_migrator:migrator_dev_pw@localhost:5432/motionexai"
pnpm --filter @motionexai/api prisma:migrate

# M3 identity/session config (required by the API)
$env:KEYCLOAK_ISSUER="http://127.0.0.1:18080/realms/master"
$env:KEYCLOAK_AUDIENCE="motionexai-api"
$env:KEYCLOAK_CLIENT_ID="motionexai-api"
$env:AUTH_SESSION_SECRET="a-strong-dev-secret-0123456789"
$env:AUTH_SESSION_TTL_SECONDS="3600"

# Run the full suite as the runtime role (LMArena PostgreSQL 17: 64 tests,
# including the 8 RLS cases and the 28 M3 authentication/tenant-guard cases)
$env:DATABASE_URL="postgresql://motionexai_app:motionexai_app_dev@localhost:5432/motionexai"
pnpm test
```

## Infrastructure verification (M0 Task 02)

**Authoring-environment Docker verification:** Docker was **not available** in
the authoring environment, so **no Compose container was started** and **no live
service connectivity was tested here**. Only **static** validation was performed
(Compose YAML parsed, `init.sh` syntax checked). The M2 RLS tests connected to a
**local PostgreSQL 17** installed directly in the sandbox — that is separate
from, and does not substitute for, Docker container verification.

**Developer's Windows Docker verification (to be done):** container startup,
health, and live connectivity for all Compose services must be confirmed by the
developer on their Windows/Docker Desktop machine. Those checks are marked
**Not verified** below until executed on the target.

| Check | Method | Result | Status |
|---|---|---|---|
| Compose YAML validity | Parsed `infra/docker/docker-compose.yml` with a YAML parser | Valid; 7 services, 6 volumes, 1 network, LiveKit profile present | Passed verification (static) |
| Compose structure | Confirmed services, profiles, depends_on, healthchecks | `keycloak` depends on `postgres` healthy; `livekit` has `livekit` profile | Passed verification (static) |
| Postgres init script | `bash -n` syntax check on `infra/docker/postgres/init.sh` | Syntax valid | Passed verification (static) |
| Container startup (all services) | `docker compose up -d` | **Not run** — Docker unavailable in authoring environment | Not verified |
| Container health | `docker compose ps` | **Not run** | Not verified |
| PostgreSQL connectivity (Docker container) | Connect to the Docker `localhost:5432` as `motionexai_app` | **Not run** — no Docker container started in the authoring environment. (The M2 RLS tests connected to a **local PostgreSQL 17** instead; see the M2 section — this does not verify the Docker PostgreSQL 16 container.) | Not verified |
| Keycloak availability | `http://localhost:8080` reachable | **Not run** | Not verified |
| Redis connectivity | `redis-cli ping` on `localhost:6379` | **Not run** | Not verified |
| MinIO availability | `http://localhost:9000` / console `:9001` | **Not run** | Not verified |
| Mailpit availability | `http://localhost:8025` | **Not run** | Not verified |
| ClamAV availability | clamd on `localhost:3310` | **Not run** | Not verified |
| LiveKit startup | `docker compose --profile livekit up -d` | **Not run** | Not verified |

> A successful Compose configuration check is **not** evidence that a service
> is working. The `Not verified` rows above must be confirmed on a machine with
> Docker Desktop installed.

## Product acceptance tests

These verify feature behavior and are **Not yet executed**. They will be run when the corresponding milestones are implemented and verified.

| Test | Subject | Status |
|---|---|---|
| AT-01 | Tenant isolation | Database isolation portion **Passed verification** (M2, 8 RLS tests); socket rooms + worker re-check Not yet executed |
| AT-02 | Identity, workspace switch, RBAC | Identity/authentication + membership-gate portion **Passed verification** (M3, 28 tests); workspace switcher UI + RBAC enforcement Not yet executed |
| AT-03 | Conditional access and session revocation | Not yet executed |
| AT-04 | Messaging, delivery, sync, search | Not yet executed |
| AT-05 | RBAC enforcement and audit | Not yet executed |
| AT-06 | Organization structure, directory, channels | Not yet executed |
| AT-07 | Meetings and calls | Not yet executed |
| AT-08 | Notification delivery and preferences | Not yet executed |
| AT-09 | Files, integrations, automation, AI | Not yet executed |
| AT-10 | Reporting, billing, compliance retention | Not yet executed |

## Issues found and fixed during verification

These were real defects caught by running the verification, not assumed:

1. **`livekit-client@2.8.2` did not exist** — replaced with the valid pinned `2.26.2`.
2. **`meeting-client` type error** — `setTrackEnabled` overloads rejected a generic `Track`; switched to `publishTrack` with `LocalTrack[]`.
3. **`auth-client` runtime bug** — `randomUrlSafeString` used `b.toString(64)` (invalid radix, max 36); reimplemented with base64url. Caught by a failing unit test.
4. **ESM/CommonJS mismatch** — shared packages were ESM-only but the NestJS API and worker are CommonJS, causing `ERR_PACKAGE_PATH_NOT_EXPORTED` at startup. Converted all shared packages to CommonJS so Node apps can `require()` them; bundlers (Next, Vitest) consume them seamlessly.
5. **`@types/express` missing** in `apps/api` — added.
6. **`HttpStatus.INTERNAL` wrong enum** — NestJS names it `INTERNAL_SERVER_ERROR`; fixed.
7. **`request.id` not on Express type** — removed reliance on a non-existent property; use header-or-generated request id.
8. **Worker depended on `@nestjs/common`** — refactored the worker to plain TypeScript so it stays independently executable without framework dependency.
9. **`not-found.tsx` used `onClick` without `'use client'`** — added the directive so the Next.js build succeeds.
10. **Unused imports** in desktop `main.ts` — removed to satisfy lint.
11. **Prisma pool leaves `app.tenant_id` as empty string after a transaction (M2)** — the RLS policy's `current_setting(...)::uuid` raised `invalid input syntax for type uuid: ""` on context-less (fail-closed) queries. Fixed by normalizing with `NULLIF(current_setting(...), '')::uuid` so both NULL and empty string mean "no context" and the comparison yields no rows. Caught by the M2 isolation test suite (cases 6–8) and fixed; all 8 cases then passed.

## Not verified (out of scope for this task)

- **Electron GUI launch** — not run (no display in the authoring verification environment); TypeScript build verified instead.
- **Docker Compose container startup and live service health (authoring environment)** — Docker was unavailable, so no container was started and no live connectivity was tested here; only static Compose/`init.sh` validation was performed. This is **authoring-environment** verification only.
- **Docker Compose container startup and live service health (developer's Windows machine)** — the owner has started and health-checked the local infrastructure and executed the M2 migration + RLS tests against the Docker **PostgreSQL 16** target (30 tests passed, including all 8 RLS). This target confirmation is now complete. (The LMArena authoring run used a local **PostgreSQL 17**; both are recorded separately above.)
- **Product features** — authentication/identity (M3) is implemented and its tests verified on PostgreSQL 17. Messaging (M7), meetings (M9), notifications (M11), and the rest are deliberately not implemented (restrictions for this task). The database foundation (M2) is implemented and its isolation tests verified on PostgreSQL 16 and 17.
