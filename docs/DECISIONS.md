# MotionexAI Messenger — Architecture Decision Records

This file is the register of architectural decisions for MotionexAI Messenger.
Approved decisions must not be silently changed. Any change to an approved decision needs a new ADR that supersedes it, and that ADR needs product owner approval.

- **Master requirements:** Enterprise Communication & Collaboration SaaS — Master Development Scope v1.0 (4 December 2026)
- **Governing instructions:** MotionexAI Messenger — Master Engineering Instructions

## Blueprint integration

The approved decisions in this file are implemented and locked in `docs/ARCHITECTURE.md` (version 1.0, 2026-12-04): application boundaries, backend module boundaries, data flows, the multi-tenancy strategy, and the extensibility requirements. `docs/REQUIREMENTS_TRACEABILITY.md` maps every requirement and acceptance test to the architecture and milestones. `docs/AI_WORK_PROTOCOL.md` governs subsequent implementation. The M0 monorepo foundation, the M2 database foundation (Prisma schema, RLS, tenant isolation), and the M3 authentication foundation (Keycloak/OIDC token validation, API session tokens, membership-based tenant guard) are implemented; later milestones are not started.

## Status legend

| Status | Meaning |
|---|---|
| Proposed | Raised by engineering; not yet approved |
| Approved | Approved by product owner; binding |
| Superseded | Replaced by a later ADR (reference given) |
| Rejected | Considered and declined |

## Decision index

| ID | Title | Status | Date |
|---|---|---|---|
| ADR-001 | Finalized core technology stack and modular monolith | Approved | 2026-12-04 |
| ADR-002 | Supporting infrastructure services | Approved | 2026-12-04 |
| ADR-003 | Repository structure: consoles in apps/web, Socket.IO in apps/api, mobile deferred | Approved | 2026-12-04 |
| ADR-004 | Keycloak tenancy model: single realm, application-managed memberships | Approved | 2026-12-04 |
| ADR-005 | Prisma with PostgreSQL Row-Level Security and transaction-scoped tenant context | Approved | 2026-12-04 |
| ADR-006 | Meetings, calls, meeting chat and screen sharing are pilot features | Approved | 2026-12-04 |
| ADR-007 | Search: PostgreSQL full-text search first, OpenSearch-ready abstraction | Approved | 2026-12-04 |

---

## ADR-001 — Finalized core technology stack and modular monolith

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner (Master Engineering Instructions §4–§5)
- **Requirements:** Master Scope §13, §16

### Context
The Master Scope lists *proposed* defaults. The Master Engineering Instructions turn them into a finalized stack. No technology may be replaced without written technical justification and approval.

### Decision
| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript (strict), Tailwind CSS, shadcn/ui |
| Backend | NestJS, TypeScript, REST (`/v1`), Socket.IO |
| Database | PostgreSQL, Prisma ORM, PostgreSQL Row-Level Security |
| Identity | Keycloak, OpenID Connect |
| Meetings | LiveKit (WebRTC SFU); meeting lifecycle managed by the application |
| Desktop | Electron: native Windows notifications, system tray, shared web UI where appropriate |
| Notifications | In-app notification system, Socket.IO events, Electron notifications, Web Push |
| Infrastructure | Docker Compose, pnpm monorepo, GitHub; Windows development environment with VS Code |

The backend starts as a **modular monolith**. Each business capability is its own NestJS module, with explicit dependencies and no circular imports. Microservices will not be introduced early.

### Consequences
- Modules must have clear boundaries so that a later split (for example the realtime gateway or workers) is a deployment change, not a rewrite.
- Mattermost, Rocket.Chat, Zulip and Element must not be forked, embedded or rebranded as the core product.

---

## ADR-002 — Supporting infrastructure services

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §5 (MSG-02), §7 (NTF-01), §9 (FILE-01), §13, §17

### Context
The Master Scope needs capabilities that the finalized core stack does not name: durable background jobs, ephemeral presence and typing state, horizontal fan-out for Socket.IO, S3-compatible object storage, malware scanning before a file is published, and a way to test transactional email locally.

### Decision
Add the following **supporting services**. They complement the core stack in ADR-001 and **do not replace any part of it**:

| Service | Purpose | Notes |
|---|---|---|
| Redis | Socket.IO adapter for multi-instance fan-out; presence and typing TTL state; rate-limit counters; short-lived caches | **Never authoritative message storage.** Every cache key includes the tenant. |
| BullMQ (on Redis) | Durable background jobs: outbox relay, notification fan-out, scheduled messages, scan pipeline, retries with jitter, dead-letter handling | Runs in `apps/worker`. Workers re-check authorization when a job executes. |
| MinIO | S3-compatible object storage for local development and self-hosted deployments | No public buckets. Short-lived signed URLs only. Separate quarantine and published areas. **Local implementation:** the upstream `minio/minio` image is no longer distributable, so the local Compose service runs **Silo** (`docker.io/pgsty/silo`), a community MinIO fork that preserves the `MINIO_*` env-var contract and on-disk format. The ADR-002 decision (S3-compatible object storage) is unchanged. |
| ClamAV | Scans uploads for malware before they are published | A file stays in `scanning` until clean. Rejected files are never published. |
| Mailpit | Captures email in local development (invitations, verification, digests) | Development and test only. Production uses an email provider approved by the owner. |

### Consequences
- The transactional outbox in PostgreSQL stays the durable source of events. BullMQ and Redis are only the delivery mechanism.
- All of these services run in `infra/docker` Docker Compose, with credentials supplied through environment variables. Real credentials are never committed.
- Production equivalents (managed Redis HA, cloud object storage, email provider) need owner approval at deployment time.

---

## ADR-003 — Repository structure

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §2 (portals), §13 (repository structure), §16

### Context
The Master Scope lists `apps/admin`, `apps/realtime`, `apps/mobile`, `packages/policy`, `packages/testing` and `infra/terraform`. The finalized architecture in the Master Engineering Instructions §5 has a smaller repository layout.

### Decision
1. The repository layout follows the finalized architecture:
   - `apps/`: `web`, `api`, `desktop`, `worker`
   - `packages/`: `ui`, `contracts`, `config`, `auth-client`, `api-client`, `realtime-client`, `meeting-client`
   - `infra/docker` and `docs`
2. The **organization admin console and platform console** live inside `apps/web` as **protected route groups**. Access is enforced on the server by API authorization. Route protection in the UI is for user experience only and is not a security control.
3. The **Socket.IO gateway** starts inside `apps/api` as its own NestJS module. It uses the Redis adapter (ADR-002) so it can scale horizontally and be extracted later without changing contracts.
4. **Mobile (React Native) is deferred** until P1 and is not part of the initial repository. Contracts and client packages stay platform-neutral so mobile can be added later.

### Consequences
- Each console bundle must not leak admin-only data. Every admin API call is authorized independently on the server.
- If the gateway is extracted into a separate application later, a new ADR is needed.

---

## ADR-004 — Keycloak tenancy model

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §2 (TEN-01), §3 (IAM-01, RBAC-01), §13 (isolation model)

### Context
The product needs one global identity per person, with separate memberships in multiple organizations. Each organization has its own roles and its own membership state.

### Decision
- Use **one Keycloak realm** for all tenants.
- Keycloak handles **authentication**: OIDC, email verification, password reset, MFA (TOTP and passkeys), session and token issuance, and rate limits.
- The **application database** handles **organization memberships, membership state, tenant roles, permissions and policy assignments**.
- Each request's tenant context comes from the authenticated identity plus a verified membership in the application database. It never comes from an untrusted request body. A tenant selected by the client (for example during a workspace switch) is only a *claim* and must be checked against an active membership on every request and socket handshake.

### Consequences
- Role changes and revocations take effect without waiting for Keycloak tokens to be reissued, because authorization reads from the application database.
- Enterprise SAML and SCIM (P1) will federate through Keycloak, with mapping into application memberships. That mapping needs its own design when P1 begins.
- Offboarding must revoke both Keycloak sessions and application-level sessions, sockets and push tokens.

---

## ADR-005 — Prisma with PostgreSQL Row-Level Security

- **Status:** Approved, with conditions
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §13 (isolation model), §14, §18 (AT-01); Master Engineering Instructions §8

### Context
Tenant isolation must be enforced at the database layer as well as in application code. Prisma has no built-in support for setting a PostgreSQL session variable per request.

### Decision
Approved on these **mandatory conditions**:
1. **Transaction-scoped tenant context.** Every tenant-scoped database operation runs inside a transaction that sets the tenant with `SET LOCAL` (or the equivalent `set_config(..., true)`). This is done through a dedicated Prisma client extension or data-access wrapper. Session-level (non-local) tenant variables are prohibited.
2. **Separate database roles:**
   - a *migration/owner* role, used only for schema migrations, never for application requests
   - a *runtime* application role that does not own tables, has no `BYPASSRLS` and is not a superuser
   - a *worker/system* path that sets tenant context per job, with no general bypass
   - **Worker/system identity clarification (owner-approved, MVP).** The "worker/system path" is an **application-level identity, not a separate PostgreSQL role** at MVP. The worker process connects as the **runtime `motionexai_app` role** and establishes transaction-scoped tenant context per job from trusted, validated job metadata. No dedicated `motionexai_worker` PostgreSQL role is created at MVP; the worker holds no migration credentials, no superuser, and no `BYPASSRLS`, and gains no cross-tenant RLS bypass. A separate worker role may be reconsidered later if compliance, auditing, or operational requirements justify it. This clarifies the approved condition above; it does not change the ADR-005 decision.
   - **Connection separation (Prisma 6.x).** The runtime and migration connections are wired as two distinct Prisma datasource URLs: `url = env("DATABASE_URL")` (Prisma Client runtime, connects as the runtime role) and `directUrl = env("DATABASE_MIGRATION_URL")` (Prisma CLI migration commands `migrate deploy` / `migrate dev` / `db push`, connect as the migration-owner). `directUrl` is a Prisma 6.x datasource field (removed in Prisma 7). The runtime `PrismaService` is never initialized with migration credentials, and migration credentials are never exposed through the application `ConfigService` (which reads `DATABASE_URL` only).
   - **Schema ownership on fresh init.** On first-time initialization of a new `pg_data` volume, `infra/docker/postgres/init.sh` runs `ALTER SCHEMA public OWNER TO "motionexai_migrator"` as the PostgreSQL initialization administrator, so the migration-owner owns the schema and every table/index/constraint the migration creates. The runtime role keeps schema `USAGE` only and never gains ownership.
3. **RLS policies** are written as SQL in migrations and enabled with `FORCE ROW LEVEL SECURITY` on every tenant-owned table.
4. **Composite tenant foreign keys** prevent references across tenants.
5. **Independent tenant-isolation tests** run against a real PostgreSQL instance using the runtime role. They cover reading, writing, updating and deleting another tenant's rows, guessed IDs, and a missing tenant context, which must fail closed and return no rows.

### Consequences
- Any connection pooler must be compatible with transaction-scoped settings. Transaction pooling is acceptable when `SET LOCAL` is used inside the transaction.
- Every tenant-scoped query pays a small per-transaction cost. This is accepted for safety.
- Using the migration role at application runtime is a release-blocking defect.
- **Verified state vs. fresh-volume initialization.** The M2 tenant-isolation verification was performed against an **existing, manually-provisioned local PostgreSQL** database whose roles, schema ownership, and applied migration were established out-of-band (the `ALTER SCHEMA public OWNER` step and the applied migration reflect that state). The **fresh-volume** path is different: on a brand-new `pg_data` volume, `init.sh` creates the roles and transfers schema ownership to the migration-owner **before** any migration runs, so `prisma migrate deploy` (as the migration-owner) creates and owns the tables from the start. The fresh-volume path is specified and statically validated but **not executed** in the authoring environment (Docker unavailable); the developer must verify it on a fresh volume before relying on it. Do not assume `init.sh` reruns against existing volumes — it is designed to run once, on first initialization only.

---

## ADR-006 — Meetings are pilot features

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §10 (CALL-01), §18 (AT-07); Master Engineering Instructions §2, §6
- **Changes from source document:** The Master Scope places calls and meetings in P1. The product owner has **moved them into the internal pilot scope**.

### Context
Meetings, audio/video calling, meeting chat and screen sharing are essential for the internal pilot.

### Decision
- Meetings, one-to-one and group audio/video calls, persistent meeting chat and screen sharing are **pilot features**.
- They are built **immediately after the core messaging foundation** (tenancy, identity, RBAC, conversations and durable messaging with realtime delivery and the web messaging client). They will not be postponed to a late milestone.
- Binding architectural rules:
  - LiveKit carries the media only. The application backend owns meeting authorization, lifecycle, participants and membership.
  - LiveKit API keys and secrets stay on the server. Clients only receive **short-lived, scoped room tokens**, issued after server-side authorization.
  - Meeting chat **reuses the existing conversation and message system**, through a conversation linked to the meeting. There is no separate messaging database.
  - Screen sharing in Electron must use secure, restricted IPC for source selection, consistent with the Electron security baseline.

### Consequences
- The milestone sequence is revised. See *Revised implementation sequence* below.
- LiveKit server (and TURN configuration where needed) is added to Docker Compose in the meetings milestone.
- Recording and transcription remain opt-in, consent-gated features under CALL-01 and are scheduled separately unless the owner decides otherwise.

---

## ADR-007 — Search strategy

- **Status:** Approved
- **Date:** 2026-12-04
- **Approved by:** Product owner
- **Requirements:** Master Scope §9 (SRCH-01), §13, §17

### Decision
- Start with **PostgreSQL full-text search**, protected by the same RLS and membership authorization as the source data.
- Access search through a **search port/interface** in the API, so that OpenSearch can be added later without changing callers or API contracts.
- Results, counts, snippets and suggestions are re-authorized against the source of truth before they are shown. Revoked or deleted content must not appear.

### Consequences
- Moving to OpenSearch later needs a new ADR, with measured evidence that it is necessary.

---

## Revised implementation sequence (per ADR-006)

Each milestone ends with a stop for owner verification before the next one starts.

| # | Milestone | Main requirements |
|---|---|---|
| M0 | Architecture blueprint, documentation baseline, traceability matrix, threat model outline | All |
| M1 | Monorepo setup, tooling, environment validation, Docker Compose infrastructure, CI skeleton | §13 |
| M2 | Database foundation: schema, database roles, RLS, tenant context, isolation tests | §14, AT-01 |
| M3 | Keycloak/OIDC authentication and membership-based tenant context | IAM-01 |
| M4 | Workspace registration and idempotent provisioning; workspace switcher | TEN-01 |
| M5 | RBAC engine, guards, permission matrix, append-only audit log | RBAC-01 |
| M6 | Members, invitations, departments, teams | IAM-01, ORG-01 |
| M7 | Conversations and durable messaging: sequence, idempotency, outbox, worker, Socket.IO, sync | MSG-01, MSG-02, AT-04 |
| M8 | Web messaging client: three-panel UI with full state coverage | §16 |
| **M9** | **Meetings and calls: LiveKit lifecycle, room tokens, audio/video, screen sharing, meeting chat on the existing conversation system** | **CALL-01, AT-07** |
| M10 | Channels, directory, presence | ORG-01, DIR-01 |
| M11 | Notifications: in-app, Socket.IO, Web Push, preferences | NTF-01 |
| M12 | Electron desktop: security baseline, tray, native notifications, deep links, screen-share source picker | §16, NTF-01 |
| M13 | Secure files: quarantine, ClamAV, signed URLs | FILE-01 |
| M14 | Search on PostgreSQL full-text search | SRCH-01 |
| M15 | Conditional access: IP/device policies, sessions, revoking live sockets (hook points designed from M3) | SEC-01, AT-03 |

The remaining P1 and P2 scope follows the Master Scope release gates. The architecture blueprint task (M0) may refine this sequence. Any change requires owner approval.

---

## Open items requiring owner decision (not yet approved)

| Item | Source |
|---|---|
| Product name and branding (working name: MotionexAI Messenger) | Master Scope §19 |
| Hosting region, data residency, retention periods, legal hold policy | §12, §19 |
| Production equivalents of supporting services (managed Redis, object storage, email provider) | ADR-002 |
| Code-signing certificates and release distribution for Electron | §16, §19 |
| Web Push VAPID key ownership and management | §7 |
| Billing provider and commercial plans | §12, §19 |
| Scope and timing of meeting recording and transcription | §10, ADR-006 |
