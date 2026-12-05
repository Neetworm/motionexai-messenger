<div align="center">

# MotionexAI Messenger

### Enterprise Communication & Collaboration SaaS

**An organization-controlled communication platform combining the immediacy of modern messaging with the structure and governance of enterprise workspaces.**

[Product Vision](#-product-vision) · [Architecture](#-architecture) · [Current Status](#-implementation-status) · [Roadmap](#-roadmap) · [Getting Started](#-getting-started)

![Status](https://img.shields.io/badge/status-internal%20pilot%20foundation-blue)
![Frontend](https://img.shields.io/badge/frontend-Next.js%20%2B%20React-111827)
![Backend](https://img.shields.io/badge/backend-NestJS-EA2845)
![Database](https://img.shields.io/badge/database-PostgreSQL%20%2B%20Prisma-336791)
![Identity](https://img.shields.io/badge/identity-Keycloak%20%2F%20OIDC-4D4D4D)
![License](https://img.shields.io/badge/license-proprietary-lightgrey)

</div>

---

## ✨ Product Vision

MotionexAI Messenger is an original, multi-tenant enterprise communication and collaboration product. The supervisor's master specification defines the long-term product as an organization-controlled platform that brings together:

- **Instant communication:** direct and group conversations, channel-based discussions, threaded replies and reliable message delivery.
- **Structured workspaces:** organizations, departments, teams, memberships and workspace-specific collaboration.
- **Enterprise identity and access:** one global identity with separate organization memberships, scoped roles and policy-enforced access.
- **Operational governance:** auditability, device and session controls, retention policies and controlled administrative access.
- **Extensible collaboration:** meetings, notifications, files, search, integrations and workflow automation as the product matures.

The guiding product principle is to own the application, data model, user experience and security boundaries. The project is being developed as an original product—not as a fork or rebrand of an existing messenger.

> **Important:** The master specification describes the intended complete product. It is not a claim that every listed capability is already implemented. This README separates verified engineering foundations, the current demonstration surface and planned product milestones.

## 🖼️ Product Preview

The following screenshots show the current application interface.

| Workspace / Screen 1 | Screen 2 |
|---|---|
| ![MotionexAI screenshot 1](docs/image/1.png) | ![MotionexAI screenshot 2](docs/image/2.png) |
| **Screen 3** | **Screen 4** |
| ![MotionexAI screenshot 3](docs/image/3.png) | ![MotionexAI screenshot 4](docs/image/4.png) |
| **Screen 5** | **Screen 6** |
| ![MotionexAI screenshot 5](docs/image/5.png) | ![MotionexAI screenshot 6](docs/image/6.png) |

**Additional application view**

![MotionexAI screenshot 7](docs/image/7.png)

## 🎯 Product Goals

The complete product is intended to provide:

1. A secure workspace model where organizations are isolated from one another.
2. A single identity that can participate in multiple organizations through distinct memberships.
3. Permission checks on the server for every protected operation—never relying on hidden UI controls as security.
4. Durable, ordered messaging with safe retries, real-time event delivery and reconnect synchronization.
5. Collaboration experiences for teams, channels, directory, meetings and notifications.
6. Enterprise-grade operational controls, audit trails and privacy-aware administration.
7. A modular architecture that can evolve without prematurely splitting into microservices.

## 🧱 Architecture

The approved technical direction is a TypeScript monorepo with a modular backend and clearly separated application responsibilities.

### High-level system architecture

```mermaid
flowchart TB
    U[Web user]
    W[Next.js Web Application]
    ID[Keycloak / OIDC]
    API[NestJS Modular API]
    DB[(PostgreSQL + Prisma + RLS)]
    REDIS[(Redis)]
    JOB[Background Worker]
    OBJ[(S3-compatible Object Storage)]
    LK[LiveKit - planned meeting media]

    U --> W
    W <--> ID
    W -->|REST /v1| API
    W <-->|Socket.IO - planned product delivery| API
    API --> DB
    API --> REDIS
    API --> JOB
    JOB --> DB
    API -. future file workflows .-> OBJ
    API -. future meeting token lifecycle .-> LK
```

### Authentication and request flow

The diagram below illustrates the intended request boundary. Identity validation and tenant membership checks are separate responsibilities; a successful login alone does not grant access to every organization.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Web as Next.js Web App
    participant Identity as Keycloak / OIDC
    participant API as NestJS API
    participant Guard as Membership Tenant Guard
    participant DB as PostgreSQL + RLS

    User->>Web: Open protected application
    Web->>Identity: OIDC Authorization Code + PKCE
    Identity-->>Web: Authentication response / tokens
    Web->>API: Request with authenticated context
    API->>Guard: Validate identity and requested tenant
    Guard->>DB: Verify organization membership
    DB-->>Guard: Membership result
    alt Membership is valid
        Guard-->>API: Establish verified tenant context
        API->>DB: Execute tenant-scoped operation
        DB-->>API: Authorized result
        API-->>Web: Response
        Web-->>User: Render permitted data
    else Membership is invalid
        Guard-->>API: Reject tenant access
        API-->>Web: Unauthorized / forbidden response
        Web-->>User: Show access error
    end
```

### Multi-tenant data isolation flow

A user's global identity can be associated with multiple organizations through distinct memberships. Tenant context must be established from a verified membership and applied to protected database operations.

```mermaid
flowchart TD
    USER[Global user identity]
    ORG_A[Organization A]
    ORG_B[Organization B]
    MEM_A[Membership A]
    MEM_B[Membership B]
    GUARD[API membership validation]
    TX[Transaction with verified tenant context]
    RLS[PostgreSQL Row-Level Security]
    DATA_A[(Organization A data)]
    DATA_B[(Organization B data)]

    USER --> MEM_A
    USER --> MEM_B
    MEM_A --> ORG_A
    MEM_B --> ORG_B
    MEM_A --> GUARD
    MEM_B --> GUARD
    GUARD --> TX
    TX --> RLS
    RLS --> DATA_A
    RLS --> DATA_B
```

### Reliable messaging flow (target design)

The master scope calls for idempotent message creation, per-conversation sequence ordering, transactional outbox events, worker-based delivery, event deduplication and cursor-based reconnect synchronization. The following is the target product flow for the messaging milestone, not a claim that end-to-end messaging is already implemented.

```mermaid
flowchart LR
    CLIENT[Web client]
    API[NestJS messaging API]
    DB[(PostgreSQL)]
    OUTBOX[(Transactional outbox)]
    WORKER[Background worker]
    REALTIME[Realtime gateway / Socket.IO]
    RECIPIENT[Recipient clients]
    CURSOR[Reconnect cursor / sync]

    CLIENT -->|Send with idempotency key| API
    API -->|Validate and sequence| DB
    API -->|Persist message + outbox atomically| OUTBOX
    DB --- OUTBOX
    OUTBOX --> WORKER
    WORKER -->|Publish event| REALTIME
    REALTIME -->|Deliver event| RECIPIENT
    RECIPIENT -->|Acknowledge / retain cursor| CURSOR
    CURSOR -->|Reconnect synchronization| API
```

### Technology Stack

| Area | Technology |
|---|---|
| Web application | Next.js, React, TypeScript |
| UI and styling | Tailwind CSS, shadcn/ui, shared `@motionexai/ui` package |
| Backend | NestJS, TypeScript, REST API under `/v1` |
| Database | PostgreSQL, Prisma ORM |
| Tenant isolation | PostgreSQL Row-Level Security (RLS) |
| Identity | Keycloak, OpenID Connect (OIDC) |
| Realtime foundation | Socket.IO client/server packages and contracts; product messaging delivery is a later milestone |
| Cache / jobs | Redis and BullMQ-oriented infrastructure plan |
| Object storage | S3-compatible storage (MinIO in local infrastructure plan) |
| Desktop | Electron application workspace |
| Meetings | LiveKit / WebRTC integration planned for the meetings pilot |
| Monorepo | pnpm workspaces |
| Testing | Vitest, TypeScript checks, ESLint and build verification |
| Source control | Git and GitHub |

### Repository Layout

```text
motionexai-messenger/
├── apps/
│   ├── web/          # Next.js web client
│   ├── api/          # NestJS API
│   ├── desktop/      # Electron desktop shell
│   └── worker/       # Background worker foundation
├── packages/
│   ├── contracts/
│   ├── config/
│   ├── ui/
│   ├── auth-client/
│   ├── api-client/
│   ├── realtime-client/
│   └── meeting-client/
├── infra/
│   └── docker/       # Local infrastructure definitions
├── docs/             # Architecture, decisions, roadmap and verification
│   └── image/        # README product screenshots
├── scripts/
├── package.json
└── pnpm-workspace.yaml
```

### Application and package relationship

The repository is organized as a monorepo. The diagram shows the high-level responsibilities and shared package relationships; it does not imply that every planned integration is already active.

```mermaid
flowchart TB
    subgraph Applications
        WEB[apps/web<br/>Next.js client]
        API[apps/api<br/>NestJS API]
        WORKER[apps/worker<br/>Background jobs]
        DESKTOP[apps/desktop<br/>Electron shell]
    end

    subgraph SharedPackages
        CONTRACTS[packages/contracts]
        CONFIG[packages/config]
        UI[packages/ui]
        AUTH[packages/auth-client]
        APICLIENT[packages/api-client]
        REALTIME[packages/realtime-client]
        MEETING[packages/meeting-client]
    end

    WEB --> UI
    WEB --> AUTH
    WEB --> APICLIENT
    WEB --> REALTIME
    WEB -. planned integration .-> MEETING
    API --> CONTRACTS
    API --> CONFIG
    WORKER --> CONTRACTS
    WORKER --> CONFIG
    DESKTOP --> UI
    DESKTOP --> AUTH
    DESKTOP --> APICLIENT
```

## 🔐 Core Engineering Principles

### Multi-tenancy and data isolation

- A user has one global identity and may have separate memberships in multiple organizations.
- Tenant context must be derived from a verified membership, not trusted from arbitrary client input.
- Tenant-owned database records carry tenant context and use composite relationships where required.
- PostgreSQL RLS is enabled and forced for the protected membership table.
- The runtime database role is non-superuser, does not own protected tables and does not have `BYPASSRLS`.
- Tenant context is applied transactionally for database operations.

### Authentication and authorization

- OIDC Authorization Code flow with PKCE is the selected browser authentication approach.
- The API validates identity and issues/validates application session context.
- A membership-based tenant guard establishes whether the authenticated identity belongs to the requested organization.
- Authentication is not equivalent to full authorization: the RBAC engine, policy enforcement and detailed permission matrix are separate planned work.

### Reliable messaging (target design)

The master scope calls for idempotent message creation, per-conversation sequence ordering, transactional outbox events, worker-based delivery, event deduplication and cursor-based reconnect synchronization. These are product requirements for the messaging milestone; they should not be inferred from a local UI preview.

## ✅ Implementation Status

This section intentionally distinguishes verified foundations from visual or planned product capabilities.

### Verified engineering foundations

| Area | Current evidence |
|---|---|
| Monorepo and workspace setup | pnpm monorepo with four application workspaces and seven shared packages |
| Shared packages | Contracts, configuration, UI, auth, API, realtime and meeting client foundations |
| Database foundation (M2) | Prisma schema and database service; organization, user and membership foundation |
| Tenant isolation (M2) | PostgreSQL RLS enabled/forced for memberships and runtime-role isolation tests |
| Authentication foundation (M3) | Keycloak/OIDC token validation, session handling and membership-based tenant guard |
| Automated verification | M3 verification report records 64 passing tests on PostgreSQL 17, including 8 RLS tests and 28 M3 auth/tenant-guard tests |
| Build quality | Test report records successful package/application builds, monorepo typecheck and lint |
| API / worker smoke checks | Health endpoint and worker startup/heartbeat smoke checks recorded in the test report |

**Verification note:** The test counts above refer to the recorded M3 verification environment. The test report distinguishes PostgreSQL 16 owner-side M2 verification from PostgreSQL 17 M2/M3 verification. It also notes that Docker Compose service startup was not verified in the authoring environment and that the Electron GUI was not launched headlessly.

### Current frontend demonstration

The current web preview uses the established light, Arctic Blue visual direction and demonstrates the workspace shell and navigation patterns, including:

- Workspace home/dashboard layout.
- Navigation between Home, Messages, Directory, Meetings, Notifications, Desktop and Settings surfaces.
- Channel navigation and conversation presentation.
- Notification-center interaction and read-state controls.
- Settings/preferences presentation.
- Desktop-experience status surface.
- Responsive shell and local demonstration interactions where implemented.

Some preview interactions use browser-local demonstration state or sample content. They are not evidence of server persistence, live multi-user messaging, real meeting media, native Electron integration or production notification delivery. Authentication may be bypassed in local demo mode; this is for local presentation only and must not be treated as a production security configuration.

## 🗺️ Roadmap

The supervisor's Master Development Scope remains the source of truth for the complete product. The approved MVP roadmap phases delivery into milestones; deferred work is re-phased, not deleted.

### Milestone progression

```mermaid
flowchart LR
    M0[M0<br/>Architecture] --> M1[M1<br/>Monorepo]
    M1 --> M2[M2<br/>Database + RLS]
    M2 --> M3[M3<br/>OIDC + Tenant Guard]
    M3 --> M4[M4<br/>Workspace Provisioning]
    M4 --> M5[M5<br/>RBAC + Audit]
    M5 --> M6[M6<br/>Members + Teams]
    M6 --> M7[M7<br/>Durable Messaging]
    M7 --> M8[M8<br/>Web Messaging]
    M8 --> M9[M9<br/>Meetings Pilot]

    style M0 fill:#dbeafe,stroke:#2563eb,color:#111827
    style M1 fill:#dbeafe,stroke:#2563eb,color:#111827
    style M2 fill:#dbeafe,stroke:#2563eb,color:#111827
    style M3 fill:#dbeafe,stroke:#2563eb,color:#111827
    style M4 fill:#fef3c7,stroke:#d97706,color:#111827
```

| Milestone | Focus | Status |
|---|---|---|
| M0 | Architecture blueprint, decisions, threat model and traceability | Complete |
| M1 | Monorepo, tooling, environment validation and infrastructure scaffolding | Complete |
| M2 | PostgreSQL / Prisma foundation, roles, RLS and tenant-isolation tests | Complete and approved |
| M3 | Keycloak/OIDC authentication and membership-based tenant guard | Implemented and verified |
| M4 | Workspace registration, idempotent provisioning and workspace switcher | Next |
| M5 | RBAC engine, permission matrix, guards and audit foundation | Planned |
| M6 | Members, invitations, departments, teams and safe background-job/outbox design | Planned |
| M7 | Conversations and durable messaging: sequencing, idempotency, outbox, Socket.IO and sync | Planned |
| M8 | Web messaging client integrated with the messaging backend | Planned |
| M9 | Meetings and calls pilot, including LiveKit lifecycle and meeting chat | Planned |

### Later product capabilities

The master specification also defines additional capabilities that are not part of the current verified implementation. They remain future scope and will be scheduled after the core pilot according to the roadmap and requirements traceability:

- Advanced conditional access, device posture and session policy management.
- Full notification delivery and escalation across browser, desktop and external providers.
- File upload, scanning, versioning and secure sharing.
- Unified search across authorized messages, people, channels and files.
- Full organization directory, guest collaboration and channel administration.
- External integrations, developer apps, bots and workflow automation.
- Tasks, AI assistance, analytics and reporting.
- Subscription/billing operations, compliance exports, retention and legal hold.
- Production-grade native desktop features and mobile applications.

## 🚀 Getting Started

### Prerequisites

- Node.js version compatible with the repository configuration.
- pnpm (the repository's package manager).
- Git.
- Docker Desktop for local infrastructure services when needed.

### Install dependencies

```bash
git clone https://github.com/Neetworm/motionexai-messenger.git
cd motionexai-messenger
pnpm install
```

### Configure environment

Use the repository's environment example files and documentation as the source of truth. Create local environment files for the web and API applications as required.

**Do not commit `.env` files, client secrets, signing keys, database passwords or real credentials.**

### Start local infrastructure

From the repository root, inspect the Compose configuration and required environment variables first:

```bash
docker compose -f infra/docker/docker-compose.yml config
```

If the local environment is configured and ready:

```bash
docker compose -f infra/docker/docker-compose.yml up -d
```

Check service status:

```bash
docker compose -f infra/docker/docker-compose.yml ps
```

### Run the web application

```bash
pnpm --filter @motionexai/web dev
```

Open [http://localhost:3000](http://localhost:3000).

### Useful verification commands

```bash
pnpm test
pnpm lint
pnpm typecheck
pnpm build
```

Run the commands from the repository root. Some database-backed tests require a reachable PostgreSQL instance and a correctly configured `DATABASE_URL`; without it, those tests may be skipped. Check `docs/TEST_REPORT.md` for the exact verification conditions.

## 📚 Project Documentation

The repository's `docs/` directory is the authoritative engineering record. Start with:

- `docs/ARCHITECTURE.md` — application boundaries, backend modules, data flows and tenancy design.
- `docs/DECISIONS.md` — approved architecture decision records.
- `docs/MVP_ROADMAP.md` — phased MVP and post-MVP scope.
- `docs/REQUIREMENTS_TRACEABILITY.md` — master requirements mapped to milestones and acceptance tests.
- `docs/PROJECT_STATE.md` — current implementation state and known gaps.
- `docs/TEST_REPORT.md` — executed verification and test evidence.
- `docs/SECURITY.md` — threat model and security controls.
- `docs/ACTIVITY_LOG.md` — chronological engineering activity.
- `docs/FILE_MANIFEST.md` — documentation and artifact inventory.

## 🤝 Development and Contribution

This is a product-engineering repository. Changes should preserve the approved architecture and be traceable to a requirement or milestone.

1. Read the relevant architecture and decision records before changing boundaries or technologies.
2. Keep tenant authorization on the server; never rely on client-side visibility.
3. Add or update tests for behavior and security boundaries.
4. Update project state, traceability and test evidence when a milestone changes.
5. Do not mark a feature complete based only on a screen or placeholder interaction.

For material architecture changes, record a decision and obtain product-owner approval before implementation.

## 📌 Project Status and Disclaimer

MotionexAI Messenger is under active development. The Master Development Scope describes the intended complete enterprise product. The current repository has verified monorepo, database-isolation and authentication foundations, alongside a frontend demonstration surface. Full end-to-end messaging, meetings, notifications and the other product capabilities must be implemented and verified in their respective milestones before being represented as production-ready.

---

<div align="center">

**MotionexAI Messenger**  
*One workspace. Better teamwork.*

</div>
