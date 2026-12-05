# MotionexAI Messenger — Project State

- **Last updated:** 2026-12-05
- **Current milestone:** M3 — Keycloak/OIDC authentication + membership-based tenant guard — **IMPLEMENTED AND VERIFIED** (PostgreSQL 17, LMArena).
- **Next milestone:** M4 — Workspace registration, provisioning and workspace switcher.

## Summary

The monorepo foundation (M0), local development infrastructure (M0 Task 02), the database foundation (M2), and the authentication foundation (M3) are built and verified. The repository `motionexai-messenger` contains all four application workspaces, seven shared packages, full root configuration, Docker Compose infrastructure, a Prisma-based multi-tenant database foundation with PostgreSQL Row Level Security enforcing tenant isolation, and a Keycloak/OIDC authentication layer with a membership-based tenant guard. Dependencies install cleanly, all packages and applications build, the monorepo type-checks and lints clean, and the test suite passes (including 8 PostgreSQL-backed RLS isolation tests and 28 M3 authentication/tenant-guard tests). Product feature code beyond authentication (messaging, meetings, notifications) is implemented in subsequent milestones.

**Verification environments are kept distinct.** The owner completed the authoritative **local verification on PostgreSQL 16** (Docker Compose): `pnpm lint` passed, the `memberships` table has `relrowsecurity = true` and `relforcerowsecurity = true` with owner `motionexai_migrator`, both application roles are non-superuser with `rolbypassrls = false`, Prisma validate/generate passed, migrations applied successfully, and the full suite passed with **30 tests (including all 8 RLS isolation tests)**. LMArena additionally confirmed the same on **PostgreSQL 17** with **34 tests (including all 8 RLS tests)** at M2. **M3 was implemented and verified on PostgreSQL 17 (LMArena)**: the full suite passes with **64 tests**, including the 8 RLS tests, the 28 new M3 authentication/tenant-guard tests, and the shared-package unit tests. RLS semantics are identical across PostgreSQL 16 and 17.

## Documented vs. verified

- **Documented** = specified in architecture, security, decision, or traceability documents and planned for a named milestone.
- **Verified** = implemented and its checks executed and passed, with results recorded in `docs/TEST_REPORT.md`.

The **monorepo foundation (M0 Task 01)**, the **database foundation (M2)**, and the **authentication foundation (M3)** are verified. All **product acceptance tests AT-01 to AT-10 remain Not yet executed** (the database portion of AT-01 is verified via the 8 RLS tests; the authentication/membership portion is verified via the M3 tests).

## What is complete and verified

| Work | Status |
|---|---|
| Application workspaces: `apps/web` (Next.js), `apps/api` (NestJS), `apps/desktop` (Electron), `apps/worker` | Passed verification |
| Shared packages: contracts, config, ui, auth-client, api-client, realtime-client, meeting-client | Passed verification |
| Root config: package.json, pnpm-workspace.yaml, .gitignore, .editorconfig, .prettierrc, ESLint, TypeScript base, Vitest | Passed verification |
| Environment validation foundation (`packages/config` + `scripts/check-env.mjs`) | Passed verification |
| Local Dev Infrastructure (`infra/docker/docker-compose.yml`) — PostgreSQL, Keycloak, Redis, MinIO, ClamAV, Mailpit + optional LiveKit profile | Config verified (YAML valid, init script valid); **container startup Not verified** in authoring environment (Docker unavailable) |
| **M2 — Database foundation: Prisma schema, generated client, NestJS `DatabaseModule`/`PrismaService` with graceful connect/disconnect** | Passed verification |
| **M2 — Foundational schema: `Organization` (tenant), `User` (global identity), `Membership` (tenant-owned)** | Passed verification |
| **M2 — DB roles: `motionexai_migrator` (schema-migration-owner) + `motionexai_app` (runtime, non-superuser, no BYPASSRLS, no table ownership)** | Passed verification |
| **M2 — Prisma connection separation: `url = DATABASE_URL` (runtime) + `directUrl = DATABASE_MIGRATION_URL` (Prisma CLI migrations, Prisma 6.x); migration creds never exposed to `ConfigService`** | Passed verification (validate + generate + `migrate deploy` on PostgreSQL 17 and PostgreSQL 16) |
| **M2 — Fresh-volume init: `init.sh` transfers `public` schema ownership to the migration-owner via `ALTER SCHEMA public OWNER`** | Specified + statically validated (syntax); **fresh-volume execution Not verified** — follow-up infrastructure item, **does not block M2 closure or M3** |
| **M2 — APPROVED AND CLOSED (owner decision)** | M2 Database Foundation approved complete. Owner-local PostgreSQL 16 (30 tests incl. 8 RLS) and LMArena PostgreSQL 17 (34 tests incl. 8 RLS) recorded separately. Worker-role decision (Option A) approved. |
| **M2 — RLS: `ENABLE`+`FORCE` on `memberships`, tenant-isolation policy, transaction-scoped `set_config('app.tenant_id', …, true)`** | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| **M2 — NestJS tenant-scoped transaction helper `transactionWithTenant` (no global mutable tenant var; uses tagged `$queryRaw` for `set_config`)** | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| **M2 — 8 PostgreSQL-backed RLS isolation tests (real policies, not mocks)** | Passed verification (PostgreSQL 16 owner-local + PostgreSQL 17 LMArena) |
| **M3 — Keycloak/OIDC token validation (`KeycloakTokenValidator`, JWKS via `jose`, issuer+audience+signature+expiry)** | Passed verification (PostgreSQL 17 LMArena) |
| **M3 — Global identity resolution (`IdentityService`, find-or-create `User` mirror from Keycloak `sub`)** | Passed verification (PostgreSQL 17 LMArena) |
| **M3 — API session tokens (HS256, `SessionService`; `sessions` table; revocation is authoritative and immediate)** | Passed verification (PostgreSQL 17 LMArena) |
| **M3 — Membership-based tenant guard (`TenantGuard` + `MembershipService`: active-membership verification under RLS, fail-closed)** | Passed verification (PostgreSQL 17 LMArena) |
| **M3 — Endpoints: `GET /v1/auth/session`, `POST /v1/auth/logout`, `POST /v1/tenants/switch`, `GET /v1/me`** | Passed verification (PostgreSQL 17 LMArena; routes mapped, guard enforced) |
| **M3 — 28 authentication/tenant-guard tests (token validation, session lifecycle, membership, cross-tenant denial)** | Passed verification (PostgreSQL 17 LMArena) |
| Full test suite passes (Vitest), including the 8 RLS isolation tests | **30 tests passed** (PostgreSQL 16, owner-local, M2); **34 tests passed** (PostgreSQL 17, LMArena, M2); **64 tests passed** (PostgreSQL 17, LMArena, M3 — adds 28 M3 authentication/tenant-guard tests + 2 config tests). The 8 RLS tests pass in every environment. |
| Full monorepo type-check (12 projects), ESLint clean, all applications build | Passed verification |
| API `/v1/health` + centralized error handling (smoke tested with DB connected) | Passed verification |

## What is not started

- **Product features:** messaging, meetings, notifications, files, search, conditional access — deliberately not implemented yet; delivered in their milestones (M4–M15).
- **M4 — Workspace registration, provisioning and workspace switcher** — next milestone, not started.
- **M5+ — RBAC, messaging, meetings, etc.** — later milestones, not started.
- **Worker/system database-role decision** — **APPROVED (Option A, MVP).** The worker reuses the runtime `motionexai_app` role; no separate `motionexai_worker` PostgreSQL role is created at MVP. The worker/system identity is an **application-level identity**, not a separate PostgreSQL role. Conditions (no migration creds, no superuser/BYPASSRLS, transaction-scoped tenant context from validated job metadata, no cross-tenant RLS bypass) are recorded in `docs/DECISIONS.md` (ADR-005 clarification) and `docs/MVP_ROADMAP.md`. A separate worker role may be reconsidered later.
- **M6 design obligation (recorded):** M6 must explicitly design safe cross-tenant job discovery and outbox processing under RLS — not through unrestricted database privileges. Recorded in `docs/ARCHITECTURE.md` §A.4.
- **MVP scope reduction** — proposed in `docs/MVP_ROADMAP.md` (awaiting owner approval). MVP = M0–M9 (core messaging + meetings pilot); Post-MVP backlog = M10–M15 + P2. The original Master Scope is preserved; deferred requirements are moved, not deleted.
- **Docker Compose supporting services** — the owner has **started and health-checked** the local infrastructure. The fresh-volume `init.sh` path (role creation + `ALTER SCHEMA public OWNER`) is **statically validated** (`bash -n`) and the existing-volume state is verified; its **execution on a brand-new volume is a follow-up infrastructure verification item** that does **not** block M2 closure or M3.
- **Electron GUI launch** — not run (no display); TypeScript build verified.
- **Product acceptance tests AT-01 to AT-10** — Not yet executed (database portion of AT-01 is verified via the 8 RLS tests).
- **`docs/SECURITY.md`** controls — the M2 tenant-isolation controls are implemented and verified on PostgreSQL 16 and 17; remaining controls (auth, WebSocket, LiveKit tokens, etc.) are specified, not yet executed.
- Owner decisions still open are listed at the end of `docs/DECISIONS.md`.

## Blocking conditions

- M3 (identity/authentication) is **complete and verified**. M4 is the next milestone.
- M2 is **closed** (approved by the owner). The fresh-volume `init.sh` execution is a follow-up, not a blocker.
- Each milestone stops for owner verification before the next begins.
