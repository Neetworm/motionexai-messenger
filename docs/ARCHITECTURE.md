# MotionexAI Messenger — Architecture Blueprint

- **Version:** 1.0
- **Date:** 2026-12-04
- **Status:** Generated — Locked. Baseline for implementation.
- **Supersedes:** Initial architecture summary in the first instruction turn.
- **Related documents:** `docs/DECISIONS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/AI_WORK_PROTOCOL.md`, `docs/SECURITY.md` (to follow), `docs/TEST_REPORT.md` (to follow)

This document defines the frozen architecture for the MotionexAI Messenger multi-tenant Enterprise Communication & Collaboration SaaS. It implements ADR-001 to ADR-007 in `docs/DECISIONS.md`. No framework has been changed and no alternative architecture is proposed.

## Contents

- [A. Application boundaries](#a-application-boundaries)
- [B. Backend module boundaries](#b-backend-module-boundaries)
- [C. Important data flows](#c-important-data-flows)
- [D. Multi-tenancy strategy](#d-multi-tenancy-strategy)
- [E. Extensibility requirements](#e-extensibility-requirements)
- [F. Architecture documentation map](#f-architecture-documentation-map)
- [G. Architecture compliance checklist](#g-architecture-compliance-checklist)

---

## A. Application boundaries

Each application has a defined job, a defined set of dependencies, and a hard boundary it must never cross. The diagram below is the governing system context.

```mermaid
flowchart LR
  KC[Keycloak<br/>identity provider]
  DB[(PostgreSQL<br/>RLS enforced)]
  REDIS[(Redis<br/>cache / pub-sub / TTL state)]
  MINIO[(MinIO<br/>S3-compatible)]
  WEB[Next.js Web Application]
  API[NestJS Modular Monolith]
  WORKER[Background Worker]
  DESKTOP[Electron Desktop Application]
  LV[LiveKit SFU]
  CLAV[ClamAV Scanner]
  MP[Mailpit]

  WEB -->|REST v1, Socket.IO, OIDC| API
  DESKTOP -->|REST v1, Socket.IO, OIDC, deep links| API
  API --> DB
  WORKER --> DB
  API --> REDIS
  WORKER --> REDIS
  API -->|issue short-lived tokens| LV
  DESKTOP -->|WebRTC media only| LV
  WEB -->|WebRTC media only| LV
  API -->|signed upload URLs| MINIO
  WORKER -->|scan requests| CLAV
  API -->|transactional email| MP
  WEB -->|OIDC auth code + PKCE| KC
  DESKTOP -->|OIDC auth code + PKCE| KC
  API -->|token validation, userinfo, revocation| KC
  WORKER -->|token validation| KC
```

### 1. Next.js web application (`apps/web`)

**Responsibilities**

- Workspace, console and application user interfaces: messaging UI (three-panel), organization admin, platform admin, meetings, notifications, files.
- Client-side state and optimistic UI updates.
- Socket.IO client sessions bound to the authenticated user.
- WebRTC client work (join room, publish/subscribe, screen share) using only server-issued LiveKit tokens.
- Local-only concerns: routing guards, loading and error presentation, form validation.

**Dependencies**

- Shared packages: `packages/ui`, `packages/contracts`, `packages/api-client`, `packages/auth-client`, `packages/realtime-client`, `packages/meeting-client`.
- `apps/api` through `/v1` REST and Socket.IO.
- Keycloak through the OIDC authorization code flow with PKCE.
- LiveKit directly for media only.

**Hard boundaries**

- The web application is never a security control. Route protection is UX only. Every authorization decision is made and enforced in the API.
- It never holds or receives LiveKit secrets, JWT signing keys, or root database credentials.
- It never writes directly to the database.

### 2. NestJS modular monolith (`apps/api`)

**Responsibilities**

- The single source of truth for business rules: tenancy, memberships, roles, conversations, messages, channels, meetings, notifications, policies, files, search, audit.
- REST API under `/v1`.
- Socket.IO realtime gateway, initially hosted inside this application as a dedicated module.
- Authorization enforcement, input validation, and tenant context establishment.
- LiveKit lifecycle management and short-lived room token issuance.
- Signed upload URL generation; Malware scanning orchestration.
- Emitting domain events to the transactional outbox.

**Dependencies**

- `apps/worker` indirectly via the outbox (API writes, worker reads and delivers).
- PostgreSQL (authoritative data), Redis (Socket.IO adapter, presence, TTL state, rate limits), MinIO (storage), Keycloak (token validation), LiveKit (room lifecycle), ClamAV (scanning), Mailpit (dev email).
- Shared packages.

**Hard boundaries**

- The API never trusts a tenant ID supplied in a request body or query parameter. Tenant context is derived from identity plus a verified membership.
- The API never uses the database migration/owner role for request-time operations.
- The API never exposes LiveKit secrets to clients.

### 3. Electron desktop application (`apps/desktop`)

**Responsibilities**

- Desktop shell running the web application's renderer with a secure bridge.
- Native Windows notifications and system tray.
- Secure deep-link handling (`motionexai://` scheme) and protocol-based deep links from the web UI.
- Screen-share source selection through restricted, allow-listed IPC channels.
- Reuse of the same OIDC flow and `/v1` contracts as the web application.

**Dependencies**

- Shared packages (`ui`, `contracts`, `api-client`, `auth-client`, `realtime-client`, `meeting-client`).
- `apps/api`.
- The bundled or remote web frontend.
- LiveKit for media.

**Hard boundaries**

- Electron renderer behaves exactly like the web app: no direct database access, no secrets.
- Only allow-listed IPC channels exist. `remote`, `nodeIntegration`, insecure webview, and `shell.openExternal` on untrusted input are forbidden.
- Screen-share IPC is restricted to a fixed enum of source types; no arbitrary path or executable arguments.

### 4. Background worker (`apps/worker`)

**Responsibilities**

- Consuming outbox events and delivering them: notification fan-out, realtime push through the Socket.IO Redis adapter, retry with jitter, dead-letter handling.
- Scheduled messages, retention/cleanup jobs, out-of-office digests.
- ClamAV scan pipeline and moving files from quarantine to published storage.
- Batch jobs that must not block HTTP response paths (indexing, summaries, report generation).

**Dependencies**

- PostgreSQL (read/write tenant-scoped data, outbox, jobs), Redis/BullMQ (queues), MinIO (file lifecycle), Keycloak (token validation for system jobs), `apps/api` **not** as a runtime dependency — it shares the database and contracts instead.
- Shared packages.

**Hard boundaries**

- Every job re-establishes tenant context and re-checks authorization at execution time. A job that ran under a tenant whose permissions changed must fail the re-check.
- The worker never becomes an unauthenticated bypass: it uses a service identity with the same runtime role, and it sets tenant context per job.
- The worker never stores or serves realtime state; it only publishes events.
- **M6 design requirement (owner-recorded).** M6 must explicitly design **safe cross-tenant job discovery and outbox processing under Row Level Security**. Job discovery and outbox polling must not rely on unrestricted database privileges or a role that bypasses RLS: the worker reads the outbox and discovers jobs through tenant-scoped, transaction-scoped context and authorized queries, and must not enumerate or act on another tenant's rows. This is a design obligation for M6, to be solved through correct RLS-scoped queries and job metadata, not through elevated database privileges.

### 5. PostgreSQL

**Responsibilities**

- Authoritative, durable storage for all tenant-owned and global business data.
- Enforcing multi-tenancy through Row-Level Security.
- Full-text search over message and content (ADR-007).
- Transactional outbox as the durable event log.

**Dependencies**

- None. It is the dependency target of `apps/api`, `apps/worker`, and migrations.

**Hard boundaries**

- Two **PostgreSQL roles** for the application database: a migration/owner role (migrations only) and a runtime application role (no `BYPASSRLS`, no superuser, no table ownership). A third role, `keycloak_app`, serves the separate Keycloak database.
- The **worker/system identity is an application-level identity, not a separate PostgreSQL role** at MVP: the worker process connects as the **runtime `motionexai_app` role** and establishes tenant context per job (see §A.4). This is consistent with the approved ADR-005 "worker/system path" condition. A dedicated `motionexai_worker` PostgreSQL role is **not** created at MVP; it may be reconsidered later if compliance, auditing, or operational requirements justify it. The worker never gains superuser, `BYPASSRLS`, or cross-tenant RLS bypass.
- Migration/owner role is never used for request-time work or by the worker. Using it at runtime is a release-blocking defect (ADR-005).
- Every tenant-owned table is `FORCE ROW LEVEL SECURITY`.

### 6. Keycloak

**Responsibilities**

- Authentication: OIDC, email verification, password reset, MFA (TOTP, passkeys), session lifecycle, token issuance and validation, rate limiting at the identity provider.
- One realm for all tenants (ADR-004).

**Dependencies**

- External identity provider services. The application is its client.

**Hard boundaries**

- Keycloak owns authentication only. Organization memberships, membership state, tenant roles, permissions and policy assignments live in our database.
- Keycloak is never the system of record for who belongs to which organization or what role they hold there.

### 7. Socket.IO

**Responsibilities**

- Realtime push: new messages, presence, typing indicators, notifications, membership changes, meeting state.
- Multi-instance fan-out through the Redis adapter.
- Tenant-scoped rooms.

**Dependencies**

- Redis (adapter, presence TTLs), the API for authentication/authorization at handshake, PostgreSQL for authoritative state.

**Hard boundaries**

- Socket.IO is a delivery channel, never the system of record. No message is considered delivered until it is durably persisted by `MessageModule`.
- Subscription authorization is checked at handshake and re-checked on every room join, with no room prefix that can be traversed to reach another tenant's data.
- Disconnect and reconnect are normal events; the client resynchronizes from the database.

### 8. LiveKit

**Responsibilities**

- Transport and mixing of audio/video media for meetings and calls.

**Dependencies**

- Issued room tokens from `apps/api`; network egress for clients.

**Hard boundaries**

- LiveKit carries media only. Meeting authorization, lifecycle, participants and membership come from our backend.
- API keys and secrets stay server-side. Clients receive short-lived, scoped room tokens only.
- Meeting chat does not go through LiveKit; it reuses the existing conversation and message system.

### 9. Shared packages (`packages/*`)

| Package | Responsibility | Depends on |
|---|---|---|
| `packages/ui` | Shared design system and components (shadcn/ui based) | `packages/contracts` |
| `packages/contracts` | Versioned DTOs, enums, event schemas, API and event contract types | none |
| `packages/config` | Shared runtime configuration validation and typed config access | none |
| `packages/auth-client` | OIDC client behavior, token storage, session state for web and desktop | `packages/contracts`, `packages/config` |
| `packages/api-client` | Typed REST client for `/v1` | `packages/contracts`, `packages/config` |
| `packages/realtime-client` | Socket.IO client wrapper, room-scoping, reconnect and sync helpers | `packages/contracts`, `packages/auth-client` |
| `packages/meeting-client` | LiveKit client wrapper: join, publish, subscribe, screen share, token refresh | `packages/contracts`, `packages/auth-client` |

**Hard boundaries**

- Packages are the contract surface. Business modules must depend on contracts, not on each other's internals.
- Packages contain no tenant IDs in hard-coded form, no secrets, and no business rules that belong in the API.
- Contract changes are versioned; breaking changes require a new contract version.

---

## B. Backend module boundaries

Each module owns its tables, its business rules, and its public contract. Modules depend one-way only. **No module may import `RealtimeModule`;** realtime is a downstream consumer of domain events and read models, never a dependency of business logic. Cross-module change is done through versioned events in `packages/contracts` and the transactional outbox.

```mermaid
flowchart TD
  A[AuthModule] --> T[TenantModule]
  A --> M[MembershipModule]
  M --> RB[RBACModule]
  T --> M
  M --> U[UserModule]
  M --> D[DepartmentModule]
  T --> D
  RB --> TE[TeamModule]
  D --> TE
  TE --> C[ConversationModule]
  M --> C
  C --> CH[ChannelModule]
  C --> MS[MessageModule]
  M --> MS
  MS -->|outbox events| RS[RealtimeModule]
  M --> RS
  MS -->|outbox events| NT[NotificationModule]
  M --> NT
  M --> P[PolicyModule]
  A --> P
  M --> AT[AttachmentModule]
  C --> AT
  C -->|read port| S[SearchModule]
  MS -->|read port| S
  M --> S
  M --> ME[MeetingModule]
  C --> ME
  P --> ME
  MS -->|audit events| AU[AuditModule]
  M --> AU
```

### Module table

| Module | Owns | Responsibilities | Permitted dependencies | Forbidden dependencies |
|---|---|---|---|---|
| **AuthModule** | session, device/session records, Keycloak client config | OIDC login/logout, token validation, session issuance and refresh, device registration, global identity resolution | `packages/contracts`, `packages/config`, Keycloak | All feature modules |
| **TenantModule** | tenant (organization), tenant settings, tenant provisioning jobs | Workspace creation with idempotent provisioning, tenant settings, tenant switch validation, tenant lifecycle | AuthModule | RealtimeModule, MeetingModule |
| **MembershipModule** | membership, membership state, tenant-scoped role assignment | Membership creation/deactivation, active membership lookup, workspace switching, membership state transitions | AuthModule, TenantModule, RBACModule | ConversationModule, MessageModule, RealtimeModule |
| **UserModule** | global user profile, user preferences, directory entries | Profile data, avatar references, presence (own state), global directory read/write | AuthModule, MembershipModule | RealtimeModule, MeetingModule |
| **RBACModule** | roles, permission definitions, role-permission mapping, role assignments | Permission matrix, role templates, permission checks, assign/remove roles | MembershipModule | RealtimeModule, MessageModule |
| **DepartmentModule** | departments, department membership | Hierarchy of departments, department membership, reporting structure | TenantModule, MembershipModule | TeamModule, RealtimeModule |
| **TeamModule** | teams, team membership | Team creation, team membership, team-based access grouping | TenantModule, DepartmentModule, MembershipModule, RBACModule | ConversationModule, RealtimeModule |
| **ConversationModule** | conversation, conversation member, conversation type | Conversation creation (DM, group, channel-backed, meeting-backed), membership, conversation lifecycle, read state containers | MembershipModule, TeamModule, DepartmentModule | RealtimeModule, NotificationModule, SearchModule |
| **ChannelModule** | channel, channel membership, channel moderation | Channel creation and settings, channel membership, posting permissions, moderation | ConversationModule, MembershipModule, RBACModule | RealtimeModule |
| **MessageModule** | message, message idempotency keys, outbox, message sequence | Message creation with sequence and idempotency, edits/deletes, reactions, outbox emission, message reads | ConversationModule, MembershipModule, AttachmentModule (attachment refs) | RealtimeModule, NotificationModule, SearchModule |
| **RealtimeModule** | socket sessions, room subscriptions, presence cache, typing TTLs | Socket.IO gateway, tenant-scoped rooms, subscription authorization, presence, typing, fan-out | AuthModule, MembershipModule, ConversationModule (read), MessageModule (read), NotificationModule (emit) | none — leaf module |
| **MeetingModule** | meeting, meeting participant, meeting room token records | Meeting creation and lifecycle, participant management, LiveKit token issuance, meeting-backed conversation link, recording/transcript hooks | MembershipModule, ConversationModule, PolicyModule, MediaProvider interface | RealtimeModule, MessageModule |
| **NotificationModule** | notification, notification preference, notification subscription, push subscriptions | Notification generation, preference resolution, in-app/Socket.IO/Web Push dispatch, deduplication, digests | AuthModule, MembershipModule, UserModule, NotificationProvider interface | RealtimeModule |
| **PolicyModule** | IP policy, device policy, session policy, policy bindings | Conditional access policies, device/IP checks, policy decision records, policy hooks for session and socket revocation | AuthModule, MembershipModule | RealtimeModule |
| **AttachmentModule** | attachment, upload, scan record, quarantine state | Signed upload URLs, metadata, ClamAV scan orchestration, quarantine-to-published transition, signed download URLs | MembershipModule, ConversationModule (attachment refs), StorageProvider interface | RealtimeModule, MessageModule |
| **SearchModule** | search index metadata (PG full-text), search queries, search log | Indexing triggers, query execution, result re-authorization, snippet generation, suggestion queries | MembershipModule, read ports of ConversationModule and MessageModule | RealtimeModule, MessageModule (no direct import — contract port only) |
| **AuditModule** | audit event, audit retention | Append-only audit capture, compliance queries, retention policy, tamper-evident hash chaining | none | all modules (modules emit to it via events/port) |

### Dependency rules

1. **One-way dependency.** If module A depends on B, B must not import A.
2. **No import of `RealtimeModule`.** Feature modules emit domain events; `RealtimeModule` consumes them.
3. **No import of `NotificationModule`.** Feature modules emit notification intents; `NotificationModule` decides delivery.
4. **Audit by emission.** Modules publish audit events; `AuditModule` is the sink. Modules depend on the audit port in `packages/contracts`, never on `AuditModule` itself.
5. **Search by read port.** `SearchModule` consumes contracts/ports from Conversation and Message. It does not read their tables directly.
6. **Providers by interface.** Any external capability (media, notifications, storage, identity federation) is consumed through an interface declared in the owning module or `packages/contracts`, with a default local implementation.
7. **Circular dependency check.** Enforced at build time (ESLint import-cycle rule and a NestJS module dependency graph test in the CI skeleton, milestone M1).

---

## C. Important data flows

Each flow states the acting component, the sequence, and the controls that must hold.

### Flow 1 — User login

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web/Desktop
  participant KC as Keycloak
  participant API as AuthModule
  participant DB as PostgreSQL

  U->>W: enter credentials
  W->>KC: OIDC authorization code + PKCE
  KC-->>W: authorization code
  W->>KC: token request (code + PKCE verifier)
  KC-->>W: access/refresh tokens, ID token
  W->>API: GET /v1/auth/session (Bearer token)
  API->>KC: validate token / userinfo
  KC-->>API: subject, claims
  API->>DB: resolve global identity + active sessions
  DB-->>API: identity, device/session record
  API-->>W: session payload, permissions source, tenant switch hints
```

**Controls:** token validation server-side; PKCE required; refresh token rotation with reuse detection; device/session record created before any tenant access; failures produce no tenant context.

### Flow 2 — Organization selection

1. Client sends `POST /v1/tenants/switch` with a requested tenant ID and an OIDC token.
2. `AuthModule` validates the token and resolves the global subject.
3. `TenantModule` loads the requested tenant and checks its state (active, not suspended).
4. `MembershipModule` verifies an **active** membership for the subject in that tenant.
5. On success the API issues a short-lived tenant-scoped session token and a permission snapshot reference. The tenant ID in the response is a result, never an input trusted on its own.
6. The client stores the tenant context in memory/secure storage and sends it as a claim on subsequent requests.

**Controls:** every later request re-verifies the membership. A tenant with suspended or revoked membership fails closed, even if the token is unexpired.

### Flow 3 — Employee authorization (permission check)

1. Any request carries identity + tenant claim.
2. `AuthModule` resolves identity; `MembershipModule` resolves active membership and tenant-scoped roles.
3. `RBACModule` resolves role → permissions and evaluates the required permission for the route or action.
4. `PolicyModule` optionally evaluates conditional access (IP range, device compliance) for protected actions.
5. `AuditModule` records the authorization decision for sensitive operations.
6. Deny is returned with a generic reason; no resource data is leaked.

**Controls:** authorization is evaluated on every request and every socket subscription. Default deny.

### Flow 4 — Sending a direct message

1. Client calls `POST /v1/conversations/{id}/messages` with an idempotency key and content.
2. Gateway establishes tenant context from identity + verified membership.
3. `ConversationModule` verifies the sender is an active member of the conversation and the tenant.
4. `MessageModule` checks the idempotency key; if the key was already used, it returns the original message with its sequence (no duplicate).
5. `MessageModule` assigns the next sequence for the conversation, persists the message, and writes an outbox event in the same transaction.
6. Response returns the message with its sequence. Clients use the sequence for ordering and gap detection.

### Flow 5 — Sending a channel message

1. Same path as Flow 4, plus `ChannelModule` checks channel posting permission for the sender's role (including moderation and slow-mode rules).
2. Messages persisted in the channel-backed conversation; outbox event emitted.
3. Moderation actions (delete, redact) are audited separately and emit their own events.

### Flow 6 — Message delivery through Socket.IO

```mermaid
sequenceDiagram
  participant API as MessageModule
  participant OB as Outbox (PostgreSQL)
  participant W as Worker
  participant R as RealtimeModule
  participant RS as Redis
  participant C as Recipient clients

  API->>OB: write message + outbox event (one transaction)
  OB-->>W: poll/deliver event
  W->>R: publish realtime event
  R->>RS: fan-out via Socket.IO Redis adapter
  RS-->>C: message.created (tenant-scoped room)
  C-->>API: ack / read receipt
```

**Controls:** delivery is at-least-once; the client deduplicates by message ID and sequence. Socket.IO is not the source of truth. Failed deliveries retry with jitter; poison events go to the dead-letter queue for inspection.

### Flow 7 — Offline message synchronization

1. On (re)connect, the client sends `GET /v1/messages?since={lastSequence}` for each visible conversation.
2. The API returns messages with sequence greater than the cursor, ordered by sequence, with pagination.
3. The client applies them, reconciles read state, and records the new cursor.
4. Gaps (missing sequences) are detected and re-requested. The sequence is authoritative, so the client never trusts arrival order over the sequence.
5. New subscriptions are authorized at handshake and per room; the subscription set is derived server-side from membership, not client-supplied.

**Controls:** cursor validation; pagination limits; re-authorization per conversation; no cross-tenant leakage via a malformed cursor.

### Flow 8 — Creating a meeting

1. Client calls `POST /v1/meetings` with participants and options.
2. `MeetingModule` verifies the creator's membership and permission in the tenant.
3. `MeetingModule` creates the meeting record and a meeting-backed conversation (reusing `ConversationModule`), then persists participants.
4. `MeetingModule` calls the LiveKit provisioning interface to create a room (or uses a pre-created room with a token grant).
5. Response returns the meeting ID, the conversation ID, and a room token **only if** the caller is a participant. Room tokens are short-lived and scoped to the meeting.

**Controls:** LiveKit API keys never reach the client. Room tokens are minted server-side per request, never cached for long periods in the client.

### Flow 9 — Joining a LiveKit room

1. Client requests `POST /v1/meetings/{id}/join`.
2. `MeetingModule` verifies membership in the tenant, membership in the meeting, and conditional access policy for the device/IP.
3. `MeetingModule` issues a short-lived, scoped LiveKit room token bound to the user, meeting and permissions.
4. Client connects to LiveKit with that token; media flows between the client and LiveKit only.
5. `MeetingModule` records join/leave events; presence in the meeting UI comes from the meeting conversation and Socket.IO, not from LiveKit internals.

**Controls:** token scope matches the participant's actual permissions (e.g. no recording capability unless granted). Token expiry is short and refresh requires re-authorization.

### Flow 10 — Sending meeting chat messages

1. The meeting chat is the meeting-backed conversation created in Flow 8.
2. The client sends through the normal message API on that conversation (Flow 4).
3. Delivery and sync use the same Socket.IO, outbox and sequence machinery as any other message.

**Controls:** meeting chat requires no new messaging database or transport. It inherits tenancy, RBAC, sequence, idempotency, search indexing and audit automatically.

### Flow 11 — Receiving desktop notifications

1. `NotificationModule` evaluates user preferences, tenant notification settings and policy.
2. For in-app: emit a Socket.IO event to the user's session.
3. For desktop: push a notification payload to the registered device subscription; the Electron shell shows the native Windows notification through the secure bridge.
4. For Web Push: deliver to the browser subscription; the web/desktop renderer shows the notification.
5. Notifications deduplicate by event ID and respect quiet hours/preferences.

**Controls:** push subscriptions are bound to a verified session and tenant; a subscription is invalidated on logout, tenant switch or revocation. Notification content is minimized; sensitive details stay behind an in-app view.

### Flow 12 — Revoking an employee session

```mermaid
sequenceDiagram
  participant A as Admin
  participant API as Membership/Policy Module
  participant DB as PostgreSQL
  participant R as RealtimeModule
  participant KC as Keycloak
  participant C as Clients

  A->>API: revoke membership/session
  API->>DB: mark membership/session revoked, audit
  API->>KC: revoke/force logout (best effort)
  API->>R: publish revocation event (tenant-scoped)
  R->>C: force disconnect + subscription cleanup
  C->>API: next request with revoked context
  API->>DB: membership check fails
  API-->>C: 401/403, no data
```

**Controls:** revocation is authoritative in our database, so it takes effect immediately even before Keycloak token expiry. Revocation also invalidates Socket.IO sessions and Web Push subscriptions for that tenant context. Audit records the actor, target, reason and timestamp.

---

## D. Multi-tenancy strategy

### 1. Global identity

- A **global user** is one identity across the entire platform, identified by the Keycloak subject (`sub`).
- The global user record stores profile data, preferences, and a link to the Keycloak subject.
- A person can be a member of many organizations; the global identity does not carry organization-specific attributes.

### 2. Tenant memberships

- A **membership** links a global user to a tenant, with state (`active`, `invited`, `suspended`, `revoked`) and a tenant-scoped display name.
- Only `active` memberships grant access.
- Membership is the single gate for every tenant-scoped operation, including REST, Socket.IO and worker jobs.

### 3. Tenant-scoped roles

- Roles are defined **per tenant**, not globally. The same person can have different roles in different organizations.
- Role definitions and assignments live in the application database (ADR-004).
- Permission checks resolve: identity → membership (tenant) → roles (tenant) → permissions.

### 4. Tenant IDs on business entities

- Every tenant-owned business entity carries a **non-null `tenantId`** column as its first foreign key column.
- Entities include (non-exhaustive): memberships, roles, departments, teams, conversations, messages, channels, notifications, policies, attachments, meetings, audit events.
- Global-only tables (global users) have no `tenantId` and are never exposed through tenant-scoped queries.

### 5. PostgreSQL Row-Level Security

- Every tenant-owned table is `FORCE ROW LEVEL SECURITY`.
- Policies grant access only where the row's `tenantId` equals the value established for the current transaction (`current_setting('app.tenant_id', true)`).
- Inserts must set `tenantId` from the established context; a mismatch is rejected.
- The runtime application role has no `BYPASSRLS`, is not a superuser, and does not own tables.

Example policy shape (written as raw SQL in migrations):

```sql
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;

CREATE POLICY messages_tenant_isolation ON messages
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
```

### 6. Composite foreign keys

- Foreign keys into tenant-owned tables include the `tenantId` in the composite, so a reference cannot cross tenants.
- Example: `messages (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id)`.
- This makes cross-tenant references impossible at the database level, independent of application code.

### 7. Transaction-scoped tenant context

- Tenant context is established **inside each transaction** using `SET LOCAL app.tenant_id = '<tenant>'` (equivalently `set_config('app.tenant_id', $1, true)`).
- It is enforced through a dedicated **Prisma client extension** (or data-access wrapper) that wraps every tenant-scoped request in a transaction and sets the variable at the start.
- **Session-level (non-local) tenant variables are prohibited.** No code may call `SET app.tenant_id` without `LOCAL`.
- Tenant context is derived from authenticated identity plus verified membership; it is never read from the request body, query string, or a client-supplied header.

### 8. How Prisma establishes tenant context safely on pooled connections

The risk with connection pools is that a setting written to a connection's **session** leaks to the next user of that connection. The design removes that risk:

1. **`SET LOCAL` is transaction-scoped.** The variable is set inside the transaction and automatically reverted when the transaction ends. It cannot survive on the connection after commit or rollback, so the next query on that connection sees no tenant context.
2. **No session-level writes.** Because no code sets a session-level tenant variable, there is nothing to leak between requests.
3. **Always inside a transaction.** The Prisma extension opens a transaction for every tenant-scoped operation. There is no tenant-scoped operation that runs outside a transaction.
4. **No tenant context by default.** If no tenant has been established, the policy expression evaluates to `NULL = NULL` → no rows for any tenant. The system fails closed.
5. **Pooler compatibility.** `SET LOCAL` is safe under transaction pooling. The dependency on a transaction per operation means the deployment must use a pooler mode compatible with per-transaction settings (transaction pooling with `SET LOCAL`, or session pooling with the same transaction-scoped wrapper). This is a deployment decision to validate in M1/M2, not a code change.
6. **Role separation.** The runtime role cannot bypass RLS, so even if context were somehow mis-set, the runtime role cannot read another tenant's rows. The migration role, which can, is never used at request time.
7. **Testing.** Independent isolation tests (below) run against real PostgreSQL with the runtime role and assert that wrong-tenant and missing-context access returns nothing.

### 9. Tenant-scoped Socket.IO rooms

- Room names are constructed as `t:{tenantId}:...` and every join is authorized against the socket's verified membership **before** the room is joined.
- No room name is ever constructed from client-supplied tenant identifiers. The tenant is resolved from the authenticated socket session.
- The Redis adapter keys on the full room name, so multi-instance fan-out stays tenant-scoped.
- On revocation or tenant switch, the server disconnects the socket and clears its subscriptions before re-issuing any new subscriptions.

### 10. Cross-tenant authorization tests

Independent tests, run against real PostgreSQL with the **runtime role**, with these cases (AT-01):

| Test | Assertion |
|---|---|
| Read other tenant's row by ID | Returns not found / empty; no row data returned |
| Update other tenant's row | Affects 0 rows; no error leakage of existence |
| Delete other tenant's row | Affects 0 rows |
| Read with no tenant context | Returns no rows (fails closed) |
| Read with mismatched tenant context | Returns no rows |
| Insert with mismatched tenant in payload | Rejected; stored `tenantId` is the context value |
| Cross-tenant foreign key reference | Rejected by the composite foreign key |
| Socket.IO join with wrong tenant | Authorization fails; socket not subscribed |
| Cursor/pagination manipulation across tenants | Returns only authorized, tenant-scoped results |
| Worker job under revoked membership | Re-authorization fails; job does not act |

---

## E. Extensibility requirements

The architecture must allow new providers, clients and capabilities without rewriting existing modules. The rule: **consume capabilities through interfaces, and extend through versioned contracts and events.**

### 1. Provider interfaces

| Interface | Purpose | Default implementation | Where used |
|---|---|---|---|
| `MediaProvider` | Create rooms, grant tokens, manage participants, recording/transcription hooks | `LiveKitMediaProvider` | MeetingModule |
| `NotificationProvider` | Deliver via Web Push, email, desktop push; manage subscriptions | `InAppNotificationProvider`, `WebPushNotificationProvider`, `MailpitEmailProvider` | NotificationModule |
| `StorageProvider` | Generate signed upload/download URLs, manage quarantine and published buckets | `MinIOStorageProvider` | AttachmentModule |
| `IdentityProvider` / directory federation | Validate tokens, resolve subjects, import/provision users, map external roles | `KeycloakIdentityProvider` | AuthModule, MembershipModule |

Rules:

- Provider interfaces are declared in `packages/contracts` or in the owning module, and implemented behind them.
- Each provider is selected by configuration. No business module imports a concrete provider directly.
- Swapping a provider (for example, a different S3-compatible store or a different push service) changes configuration, not module code.

### 2. Versioned API and event contracts

- **REST:** all routes under `/v1`. Breaking changes require `/v2` with a migration path; `/v1` remains supported until the owner approves deprecation.
- **Events:** every domain event in the outbox carries a `schemaVersion` and `eventType` in `packages/contracts`. Consumers must tolerate unknown fields (forward compatibility) and reject unknown `schemaVersion` safely.
- **Event immutability:** once an event contract is published, its fields are additive-only within the same version. Renaming or repurposing requires a new version.
- **Compatibility tests:** contract tests run in CI to prevent breaking changes to published DTOs and event schemas.

### 3. Adding future capabilities without rewriting

**Mobile clients (P1)**

- Mobile consumes the same `/v1` REST and Socket.IO contracts, and the same OIDC flow, through its own client package.
- Because contracts are versioned and clients are separate consumers, adding mobile changes no backend module.
- If mobile needs platform-specific behavior (push, background sync), it uses the existing NotificationProvider and the same sync cursor flow.

**AI (AI-01)**

- AI is a consumer of the same events and read ports (summaries, draft assistance, search). It is introduced as a worker capability and a provider behind an interface, not as a change to Message/Conversation logic.
- AI output is stored as regular content with tenant scoping and is subject to the same RLS, audit and search rules.
- Human-in-the-loop and consent boundaries are enforced by PolicyModule hooks, not scattered across modules.

**WhatsApp integration (INT-01)**

- WhatsApp becomes a **channel/messaging adapter** behind a messaging provider interface: it maps external messages into the existing conversation and message system, with tenant scoping, sequence, idempotency, outbox and audit.
- External inbound messages enter through the worker and the same message persistence path. No new messaging storage is created.
- Provider-specific concerns (webhook signature verification, rate limits, message templates) live entirely inside the adapter and the worker.

**Workflow automation (TASK-01)**

- Automation is a set of scheduled/triggered workers that emit events and call the same `/v1` contracts with a service identity and tenant context.
- Workflow state is stored as tenant-scoped business data and is subject to RLS and audit.
- Rule evaluation is pluggable behind a workflow provider interface, so new trigger sources do not touch existing modules.

**OpenSearch later**

- `SearchModule` already sits behind a search port. Moving from PostgreSQL full-text to OpenSearch changes the implementation behind the port and the indexing pipeline, not the API or the consuming modules (ADR-007).

---

## F. Architecture documentation map

| Document | Purpose | Current status |
|---|---|---|
| `docs/ARCHITECTURE.md` | This blueprint: boundaries, modules, flows, tenancy, extensibility, compliance checklist | Generated — locked |
| `docs/DECISIONS.md` | ADR-001 to ADR-007, revised milestone sequence, open owner items | Updated — blueprint integrated |
| `docs/REQUIREMENTS_TRACEABILITY.md` | Requirement → module, contract, test and milestone mapping | Generated |
| `docs/AI_WORK_PROTOCOL.md` | Rules for AI-driven implementation: delivery format, verification, no fabrication, status labels | Generated |
| `docs/SECURITY.md` | Initial threat model and security controls (tenant isolation, authentication, authorization, WebSockets, LiveKit tokens, Electron IPC, file uploads, secrets) | Generated — M0 |
| `docs/PROJECT_STATE.md` | Live project state and current milestone | Updated |
| `docs/ACTIVITY_LOG.md` | Chronological activity log | Updated |
| `docs/FILE_MANIFEST.md` | File manifest | Updated |
| `docs/TEST_REPORT.md` | Verified test results (created when tests are executed) | Not yet executed |

---

## G. Architecture compliance checklist

Every item below must be true before a milestone is considered complete. Statuses are updated as verification happens; nothing here is marked verified until it is executed and passed.

### Boundaries

- [ ] `apps/web`, `apps/api`, `apps/desktop`, `apps/worker` each have a single defined responsibility and no overlapping authority.
- [ ] No client (web or desktop) holds LiveKit secrets, database credentials, or JWT signing keys.
- [ ] The web and desktop apps never write directly to the database.
- [ ] The worker never bypasses tenant context or authorization re-checks.
- [ ] PostgreSQL uses two application-database roles (migration/owner, runtime) plus the separate Keycloak role; the worker is an application-level identity on the runtime role (not a separate PostgreSQL role at MVP), with the migration role never used at request time or by the worker.
- [ ] Keycloak is used only for authentication; memberships and roles remain in the application database.
- [ ] Socket.IO is a delivery channel only; no message is considered delivered before durable persistence.
- [ ] LiveKit carries media only; meeting authorization and lifecycle come from the backend.
- [ ] Shared packages contain no secrets and no tenant-hardcoded data.

### Modules

- [ ] All 17 modules exist as described, with the permitted dependency list enforced.
- [ ] No module imports `RealtimeModule`; realtime is a downstream consumer of events.
- [ ] No module imports `NotificationModule`; notification is triggered by events.
- [ ] No circular module dependencies (enforced by build-time rule and a module graph test).
- [ ] Audit is append-only and emitted via events/port; no module depends on `AuditModule` for business logic.
- [ ] Search consumes Conversation/Message through read ports, not direct table access.

### Data flows

- [ ] Login validates tokens server-side and creates a device/session record before any tenant access.
- [ ] Organization selection re-verifies active membership on every subsequent request.
- [ ] Authorization is evaluated on every request and every socket subscription, default deny.
- [ ] Direct and channel messages use sequence + idempotency and write the outbox in the same transaction.
- [ ] Socket.IO delivery is at-least-once with client deduplication by ID and sequence.
- [ ] Offline sync uses a server-issued cursor, gap detection and per-conversation re-authorization.
- [ ] Meeting creation and joining issue short-lived, scoped LiveKit tokens and never expose secrets.
- [ ] Meeting chat reuses the existing conversation and message system.
- [ ] Desktop notifications respect preferences, are bound to a verified session, and are invalidated on revocation.
- [ ] Session revocation is authoritative in the database, forces socket disconnect, and fails subsequent requests closed.

### Multi-tenancy

- [ ] Global identity is separate from tenant membership.
- [ ] Only active memberships grant access; all states are enforced.
- [ ] Roles are tenant-scoped.
- [ ] Every tenant-owned entity has a non-null `tenantId`.
- [ ] Every tenant-owned table is `FORCE ROW LEVEL SECURITY` with a tenant-isolation policy.
- [ ] Composite foreign keys include `tenantId` and prevent cross-tenant references.
- [ ] Tenant context is set with `SET LOCAL` inside a transaction via the Prisma extension; no session-level tenant variables exist.
- [ ] Missing tenant context returns no rows (fails closed).
- [ ] The runtime database role cannot bypass RLS.
- [ ] Socket.IO rooms are tenant-scoped and authorized before join.
- [ ] The full cross-tenant authorization test matrix (section D.10) is implemented and passing against real PostgreSQL with the runtime role.

### Extensibility

- [ ] `MediaProvider`, `NotificationProvider`, `StorageProvider` and identity federation interfaces are declared and consumed through configuration, not direct imports.
- [ ] REST is under `/v1`; breaking changes require a new version with a migration path.
- [ ] Domain events carry `schemaVersion` and `eventType`; consumers are forward-compatible.
- [ ] Contract/compatibility tests run in CI to protect published DTOs and event schemas.
- [ ] Mobile, AI, WhatsApp integration and workflow automation can be added as new consumers/providers without changing existing module logic (documented in E.3).

### Documentation

- [ ] `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/AI_WORK_PROTOCOL.md`, `docs/SECURITY.md` are present and consistent.
- [ ] Documented controls and acceptance tests are distinguished from verified controls and tests; nothing is marked verified unless executed and passed.
- [ ] `docs/PROJECT_STATE.md`, `docs/ACTIVITY_LOG.md`, `docs/FILE_MANIFEST.md` are updated for this milestone.
- [ ] Every status label used is one of: Generated, Integrated, Not yet executed, Passed verification, Failed verification.
- [ ] No implementation code exists yet; this blueprint is the baseline for milestone M1.
