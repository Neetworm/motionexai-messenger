# MotionexAI Messenger

MotionexAI Messenger is a multi-tenant communication and collaboration web pilot. Its Arctic Blue interface connects authenticated workspaces with messaging and collaboration features while keeping authorization and tenant boundaries in the API and database.

This repository contains the accepted local pilot implementation. It is not a claim of production readiness. The pilot owner verified successful sign-in and retention of the existing workspace and data after the migration-14 local promotion on 14 December 2026.

## Pilot capabilities

- Keycloak OIDC sign-in and application sessions, organization membership, workspace switching, and employee administration.
- Departments, teams, public and private channels, persistent messages, delivery/read state, and realtime synchronization.
- Secure file workflows, permission-aware search, in-app notifications and preferences, announcements, tasks, conditional access, and meeting controls.
- Responsive Option B premium interface using the Arctic Blue visual theme.

Server-side authorization and tenant isolation are mandatory for every protected resource. UI visibility is not an authorization control. See [Security and limitations](docs/SECURITY.md).

## Architecture

The product is a pnpm TypeScript monorepo with a Next.js web client, NestJS modular API, PostgreSQL with Prisma and row-level security, Keycloak OIDC, and Socket.IO. Docker Compose supplies local supporting services; see [Architecture](docs/ARCHITECTURE.md) and [approved decisions](docs/DECISIONS.md).

## Local pilot startup

This accepted Windows pilot uses protected local runtime configuration and a production frontend build. Preserve the existing `.env`, `apps/web/.env.local`, protected runtime configuration, and private storage settings. Never copy root credentials into application configuration or commit real environment files.

From the repository root in PowerShell, after required local services are healthy:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @motionexai/web build
.\Start-MotionexAI-O14.ps1 -Mode CoreOnly -Migration14DatabasePromotionApproved
```

The startup script checks the configured database identity and completed migration-14 ledger, validates frontend OIDC configuration and build freshness, then delegates to the preserved O-13A launcher. `CoreOnly` does not assert LiveKit readiness or meeting media availability. Follow [local development and operations](docs/LOCAL_DEVELOPMENT.md) before rebuilding or starting services. Do not run a database migration as part of ordinary startup.

## Development checks

Run from the repository root:

```powershell
pnpm typecheck
pnpm test
pnpm build
```

Database-backed tests must use the centralized isolated-database guard and restricted test roles. Never use a demonstration database for fixtures. See [Testing](docs/TESTING.md).

## Documentation

- [Product and pilot scope](#pilot-capabilities)
- [Architecture](docs/ARCHITECTURE.md)
- [Security and known limitations](docs/SECURITY.md)
- [Local setup and operations](docs/LOCAL_DEVELOPMENT.md)
- [Testing](docs/TESTING.md)
- [Final repository handover](docs/FINAL_HANDOVER.md)
- [O-14R verification evidence](O14R_VERIFICATION_REPORT.md)
- [Option B UI integration record](O14_UI_INTEGRATION_REPORT.md)
- [Local Keycloak callbacks](docs/LOCAL_KEYCLOAK_CLIENT_CONFIGURATION.md)
- [Trusted proxy configuration](docs/CONDITIONAL_ACCESS_PROXY.md)

`AGENTS.md` contains repository-specific development and security invariants. Older milestone progress and candidate reports were removed; the latest O-14 verification and UI integration records remain as dated evidence.
