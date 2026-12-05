# MotionexAI Messenger — File Manifest

Lists every file created, modified or deleted, with its current status.

## Documentation

| Path | Purpose | Created | Last changed | Status |
|---|---|---|---|---|
| `docs/DECISIONS.md` | Architecture decision register (ADR-001 to ADR-007), revised milestone sequence, open owner items. ADR-005 gains the owner-approved worker/system identity clarification (application-level identity on the runtime role, not a separate PostgreSQL role at MVP) | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/ACTIVITY_LOG.md` | Chronological activity log | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/FILE_MANIFEST.md` | This manifest | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/ARCHITECTURE.md` | Final implementation blueprint: boundaries, modules, flows, tenancy, extensibility, compliance checklist. §A.5 and G-checklist reconciled: worker/system identity is an application-level identity on the runtime role (not a separate PostgreSQL role at MVP); §A.4 records the M6 cross-tenant job-discovery/outbox design obligation | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/REQUIREMENTS_TRACEABILITY.md` | Requirement and acceptance-test mapping to architecture, modules and milestones | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/AI_WORK_PROTOCOL.md` | Rules governing AI implementation work: delivery format, verification, no fabrication, status labels | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/PROJECT_STATE.md` | Live project state, current milestone, documented-vs-verified distinction | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/SECURITY.md` | Initial threat model and security controls | 2026-12-04 | 2026-12-04 | Generated (documented); controls not yet executed |
| `docs/TEST_REPORT.md` | Verified test results for the foundation and status of acceptance tests | 2026-12-04 | 2026-12-04 | Integrated |
| `docs/MVP_ROADMAP.md` | Revised MVP roadmap (scope reduction): MVP = M0–M9 core messaging + meetings pilot; Post-MVP backlog = M10–M15 + P2. Preserves the original Master Scope (deferred requirements moved, not deleted). Records the approved worker-role decision (Option A) and M6 outbox/job-discovery design obligation. **APPROVED by the owner; M3 marked complete** | 2026-12-04 | 2026-12-05 | Integrated |

## Root repository configuration

| Path | Purpose | Status |
|---|---|---|
| `package.json` | Root workspace, scripts, pinned devDependencies, pnpm/engines, and the ESLint config (moved here from `.eslintrc.cjs` so lint works even if dotfiles are missed) | Passed verification |
| `pnpm-workspace.yaml` | pnpm workspace definition (apps/*, packages/*) | Passed verification |
| `.gitignore` | Ignores build output, node_modules, .env, caches | Passed verification |
| `.editorconfig` | Consistent editor settings | Passed verification |
| `.prettierrc` | Single formatter config | Passed verification |
| `.eslintrc.cjs` | **DELETED** — ESLint config moved into root `package.json` `eslintConfig` | Deleted |
| `tsconfig.base.json` | Strict shared TypeScript base | Passed verification |
| `vitest.config.ts` | Single test runner config | Passed verification |
| `.env.example` | Environment template (foundation + local-dev infra connection values, updated M0 Task 02) | Passed verification |
| `README.md` | Project overview, layout, setup, scripts, and local infrastructure guide (updated M0 Task 02) | Passed verification |
| `scripts/check-env.mjs` | Environment validation foundation | Passed verification |

## Applications

| Path | Purpose | Status |
|---|---|---|
| `apps/web/package.json`, `tsconfig.json`, `next.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `next-env.d.ts` | Next.js web app configuration | Passed verification |
| `apps/web/app/{layout,page,globals,error,loading,not-found}.tsx` | App Router pages, layout, error/loading/404 boundaries | Passed verification |
| `apps/web/components/ui/button.tsx` | Reusable UI usage demo (imports @motionexai/ui) | Passed verification |
| `apps/api/package.json`, `tsconfig.json`, `.env.example` | NestJS API configuration | Passed verification |
| `apps/api/src/main.ts` | API bootstrap, /v1 prefix, global filters/interceptors | Passed verification |
| `apps/api/src/app.module.ts` | Root module | Passed verification |
| `apps/api/src/config/{config.module,config.service}.ts` | Configuration module and typed service | Passed verification |
| `apps/api/src/health/{health.module,health.controller}.ts` | Health endpoint | Passed verification |
| `apps/api/src/common/filters/all-exceptions.filter.ts` | Centralized error handling | Passed verification |
| `apps/api/src/common/logger/{logger.module,logger.service}.ts` | Structured logging foundation | Passed verification |
| `apps/api/src/common/interceptors/logging.interceptor.ts` | Request logging interceptor | Passed verification |
| `apps/desktop/package.json`, `tsconfig.json` | Electron desktop config | Passed verification |
| `apps/desktop/src/main/{main,windows,tray,notifications}.ts` | Secure main process, windows, tray, notifications | Passed verification |
| `apps/desktop/src/preload/preload.ts` | Secure preload bridge (contextBridge, allow-listed IPC) | Passed verification |
| `apps/desktop/src/shared/ipc-channels.ts` | IPC channel allow-list | Passed verification |
| `apps/worker/package.json`, `tsconfig.json`, `.env.example` | Worker config | Passed verification |
| `apps/worker/src/{main,worker.service,logger.service}.ts` | Standalone worker bootstrap, service, logger | Passed verification |

## Shared packages

| Path | Purpose | Status |
|---|---|---|
| `packages/contracts/**` | Versioned API + event contracts and tests | Passed verification |
| `packages/config/**` | Typed env config + validation and tests | Passed verification |
| `packages/ui/**` | shadcn-style UI primitives (cn, Button) and tests | Passed verification |
| `packages/auth-client/**` | OIDC PKCE client boundary and tests | Passed verification |
| `packages/api-client/**` | Typed REST client and tests | Passed verification |
| `packages/realtime-client/**` | Socket.IO wrapper (tenant-scoped rooms) and tests | Passed verification |
| `packages/meeting-client/**` | LiveKit client wrapper and tests | Passed verification |

## Database foundation (M2 — Prisma, PostgreSQL RLS, Tenant Isolation)

| Path | Purpose | Status |
|---|---|---|
| `apps/api/prisma/schema.prisma` | Prisma schema: `Organization` (tenant), `User` (global identity), `Membership` (tenant-owned, composite unique on tenant+user, tenant-scoped role on membership). Datasource wires `url = env("DATABASE_URL")` (runtime) + `directUrl = env("DATABASE_MIGRATION_URL")` (Prisma CLI migrations, Prisma 6.x) | Passed verification |
| `apps/api/prisma/migrations/20261204201424_init_tenant_foundation/migration.sql` | Initial migration: DDL + grants to runtime role + `ENABLE`+`FORCE ROW LEVEL SECURITY` + tenant-isolation policy on `memberships` | Passed verification |
| `apps/api/prisma/migrations/migration_lock.toml` | Prisma migration lock (provider pin) | Passed verification |
| `apps/api/src/database/database.constants.ts` | Role names + `app.tenant_id` GUC setting name | Passed verification |
| `apps/api/src/database/prisma.service.ts` | Centralized `PrismaClient` wrapper: connect/disconnect lifecycle + `transactionWithTenant` (transaction-scoped tenant context via tagged `$queryRaw` `set_config('app.tenant_id', …, true)`) | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| `apps/api/src/database/database.module.ts` | Global NestJS module providing `PrismaService` | Passed verification |
| `apps/api/src/database/__tests__/tenant-isolation.test.ts` | 8 PostgreSQL-backed RLS isolation tests (real policies, not mocks). Cases 4–5 strengthened to assert the other tenant's row is unchanged after a rejected cross-tenant update/delete; cleanup failures now logged, not silently swallowed | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| `apps/api/package.json` | Added pinned `prisma@6.19.3` + `@prisma/client@6.19.3` and `prisma:*` scripts | Passed verification |
| `apps/api/.env.example` | `DATABASE_URL` (runtime) + `DATABASE_MIGRATION_URL` (migration-owner, wired to Prisma `directUrl`) | Passed verification |
| `apps/api/src/app.module.ts` | Imports `DatabaseModule` | Passed verification |
| `apps/api/src/config/config.service.ts` | Exposes `databaseUrl` | Passed verification |
| `packages/config/src/schema.ts`, `validator.ts` | Added `DatabaseConfig` (`DATABASE_URL`) to `ApiConfig` | Passed verification |
| `packages/config/src/__tests__/config.test.ts` | Config tests updated for required `DATABASE_URL` | Passed verification |
| `infra/docker/postgres/init.sh` | Added `motionexai_migrator` (schema-migration-owner, CREATEDB); runtime role reduced to `CONNECT`+schema `USAGE`; fresh-volume init transfers `public` schema ownership to the migration-owner via `ALTER SCHEMA public OWNER` | Passed verification (syntax) |
| `infra/docker/docker-compose.yml` | Added `MIGRATOR_DB_USER`/`MIGRATOR_DB_PASSWORD` env to postgres service | Passed verification (YAML) |
| `infra/docker/.env.example` | Documented migrator credentials | Generated |
| `vitest.config.ts` | Test glob extended to include `apps/*/src/**/__tests__` | Passed verification |

## Authentication foundation (M3 — Keycloak/OIDC + membership-based tenant guard)

| Path | Purpose | Status |
|---|---|---|
| `apps/api/src/auth/auth.module.ts` | NestJS `AuthModule`: provides `TokenValidator` (Keycloak JWKS), `AuthService`, `IdentityService`, `SessionService`, `MembershipService`, `TenantGuard`; registers the three controllers | Passed verification |
| `apps/api/src/auth/token-validator.ts` | `TokenValidator` interface + `KeycloakTokenValidator` (jose `createRemoteJWKSet` + `jwtVerify`, enforces issuer + audience + signature + expiry); `TOKEN_VALIDATOR` injection token; `InvalidTokenError` | Passed verification |
| `apps/api/src/auth/session-token.ts` | HS256 session-token sign/verify (`SignJWT`/`jwtVerify`); carries `sub`/`sid`/`tid`; `InvalidSessionTokenError` | Passed verification |
| `apps/api/src/auth/session.service.ts` | Session lifecycle: issue/validate/revoke/bind-tenant; revocation is authoritative via the `sessions` record (checked on every validate) | Passed verification |
| `apps/api/src/auth/identity.service.ts` | Global identity resolution: find-or-create the `User` mirror from the Keycloak `sub` | Passed verification |
| `apps/api/src/auth/membership.service.ts` | Active-membership verification under RLS (tenant-scoped transaction, fail-closed) — the single tenant gate | Passed verification |
| `apps/api/src/auth/tenant-guard.ts` | Membership-based `TenantGuard` (CanActivate): validates session, reads tenant from the server-issued session, verifies active membership, attaches `request.auth`; 401/403 fail-closed | Passed verification |
| `apps/api/src/auth/auth.service.ts` | Orchestrates Flow 1 (session) and Flow 2 (tenant switch); maps domain errors to HTTP 401/403 | Passed verification |
| `apps/api/src/auth/auth.controller.ts` | `GET /v1/auth/session`, `POST /v1/auth/logout` | Passed verification |
| `apps/api/src/auth/tenant.controller.ts` | `POST /v1/tenants/switch` | Passed verification |
| `apps/api/src/auth/me.controller.ts` | `GET /v1/me` (protected by `TenantGuard`) | Passed verification |
| `apps/api/src/auth/__tests__/token-validator.test.ts` | 7 tests: real JWKS server + real RS256 tokens (valid, wrong audience/issuer, expired, malformed, empty, wrong key) | Passed verification |
| `apps/api/src/auth/__tests__/session-token.test.ts` | 6 tests: HS256 sign/verify, tamper/wrong-secret/expired/empty rejection | Passed verification |
| `apps/api/src/auth/__tests__/tenant-guard.test.ts` | 7 tests: tenant-context establishment, missing tenant, cross-tenant denial, invalid/revoked session, inactive membership (real RLS) | Passed verification |
| `apps/api/src/auth/__tests__/auth.service.test.ts` | 8 tests: session issuance, first-login identity creation, invalid token, tenant switch, switch denial, suspended tenant, logout revocation (real RLS) | Passed verification |
| `apps/api/prisma/schema.prisma` | Added global `Session` model (`sessions` table, `currentTenantId`, `expiresAt`, `revokedAt`); `User` gains `sessions` relation | Passed verification |
| `apps/api/prisma/migrations/20261205010000_add_auth_sessions/migration.sql` | Creates global `sessions` table (no RLS); grants runtime role `SELECT/INSERT/UPDATE`; owned by `motionexai_migrator` | Passed verification |
| `apps/api/package.json` | Added `jose@6.2.19` dependency | Passed verification |
| `apps/api/.env.example` | Added `KEYCLOAK_ISSUER`, `KEYCLOAK_AUDIENCE`, `KEYCLOAK_CLIENT_ID`, `AUTH_SESSION_SECRET`, `AUTH_SESSION_TTL_SECONDS` | Passed verification |
| `infra/docker/.env.example` | Added Keycloak issuer/audience/client + session secret/TTL for the API | Generated |
| `packages/contracts/src/auth.ts` | Auth contract types: `AuthenticatedIdentity`, `SessionTokenClaims`, `SessionResponse`, `TenantSwitchRequest/Response`, `MeResponse`, `AUTH_PATHS` | Passed verification |
| `packages/contracts/src/index.ts` | Exports the new `auth` module | Passed verification |
| `packages/config/src/schema.ts` | Added `KeycloakConfig`, `SessionConfig`, `IdentityConfig` to `ApiConfig` | Passed verification |
| `packages/config/src/validator.ts` | Added `buildIdentityConfig` (validates issuer URL, session secret min length 16, TTL) | Passed verification |
| `packages/config/src/__tests__/config.test.ts` | Config tests updated for required identity vars; added weak-secret and malformed-issuer rejection cases (11 tests) | Passed verification |
| `apps/api/src/config/config.service.ts` | Exposes `keycloak` and `session` config getters | Passed verification |
| `apps/api/src/app.module.ts` | Imports `AuthModule` | Passed verification |

## Local infrastructure (M0 Task 02)

| Path | Purpose | Status |
|---|---|---|
| `infra/docker/docker-compose.yml` | Compose config: PostgreSQL, Keycloak, Redis, Silo (object storage, `minio` service name), ClamAV, Mailpit + optional LiveKit profile | Config verified (YAML valid); startup Not verified |
| `infra/docker/.env.example` | Documents infra env vars (ports, credentials, volumes) | Config verified |
| `infra/docker/postgres/init.sh` | Creates app + Keycloak databases and non-superuser users on first init | Syntax verified |
| `infra/docker/README.md` | Infrastructure architecture, ports, startup/shutdown/reset procedures; MinIO references corrected to Silo (actual Compose image) and stale image tags updated | Generated |

## Deleted files
None.
