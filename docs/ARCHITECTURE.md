# Architecture

## System shape

The product is a TypeScript monorepo and modular monolith. The API owns business rules, persistence, authorization, and tenant context. PostgreSQL is the source of truth; Socket.IO carries realtime events. Supporting services run locally through Docker Compose.

```mermaid
flowchart LR
  Browser[Next.js web] -->|OIDC / REST / Socket.IO| API[NestJS API]
  Browser <-->|OIDC| KC[Keycloak]
  API --> DB[(PostgreSQL + Prisma + RLS)]
  API <--> Redis[Redis]
  API --> Obj[S3-compatible private storage]
  API --> Worker[Background worker]
  Worker --> DB
  API -. meeting tokens .-> LK[LiveKit]
```

## Repository boundaries

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js interface, OIDC client, workspace state, API/realtime clients |
| `apps/api` | NestJS modules, REST and Socket.IO, domain policy, database access |
| `apps/worker` | Background processing with authorization rechecked at execution time |
| `apps/desktop` | Electron shell; desktop distribution is outside the local web pilot |
| `packages/*` | Shared contracts, configuration, UI, auth, API, realtime and meeting clients |
| `infra/docker` | Local PostgreSQL, Keycloak, Redis, private object storage, scanner and supporting services |

## Authentication and tenant boundary

The browser uses OIDC authorization code flow with PKCE. The API validates identity and application session state, resolves an active organization membership, then derives tenant context server-side. User, membership, and tenant identifiers are distinct; organization-specific assignment uses the server-resolved membership.

Database access uses Prisma transactions that set `app.tenant_id` transaction-locally. Row-level security is enabled and forced where defined. Runtime and migration connections use separate restricted database roles; runtime code must never use migration credentials. Database RLS is defense in depth and does not replace API authorization.

## Messaging and notification flow

PostgreSQL stores messages and notification history. Message writes and outbox work are transactional and idempotent; Socket.IO delivers authorized events and reconnect synchronization recovers missed state. Notifications use the same persistence and delivery infrastructure. List, count, direct-read, worker, and deep-link paths must apply current resource authorization, tenant scope, and membership state.

## Approved technology decisions

The binding decision register is [DECISIONS.md](DECISIONS.md). Do not add microservices, replace the database, bypass transaction-scoped tenant context, or relax authorization for performance without a reviewed architecture decision.
