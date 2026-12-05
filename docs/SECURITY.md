# MotionexAI Messenger — Security Model and Threat Model

- **Version:** 1.1
- **Date:** 2026-12-04
- **Status:** Corrected — M2 database tenant isolation is **verified** through eight PostgreSQL-backed RLS tests. All other security controls remain **specified, not verified**.
- **Related:** `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/AI_WORK_PROTOCOL.md`

This document defines the security posture of MotionexAI Messenger and a threat model across the areas required before implementation: tenant isolation, authentication, authorization, WebSockets, LiveKit tokens, Electron IPC, file uploads, and secrets. It is a **documentation correction**, not an architectural redesign. Every control described here is consistent with the locked architecture in `docs/ARCHITECTURE.md` and the approved decisions in `docs/DECISIONS.md`.

> **Status note.** The **database tenant-isolation control (M2)** is **verified**: the three separated database roles, `ENABLE`+`FORCE ROW LEVEL SECURITY`, the tenant-isolation policy, and the transaction-scoped tenant context were implemented and confirmed by eight PostgreSQL-backed RLS tests executed against real databases — the owner-local **PostgreSQL 16** (Docker Compose) and the LMArena **PostgreSQL 17** authoring environment (see `docs/TEST_REPORT.md`). Both runs passed. Every **other** control in this document is **specified, not verified**. Verification happens when the corresponding milestone is implemented and its tests are executed; results are recorded in `docs/TEST_REPORT.md`. No control is marked as passed until it has been tested and confirmed.

## 1. Security principles

1. **Tenant isolation is enforced at the database, not only in application code.** Row-Level Security and composite foreign keys are the backstop.
2. **Tenant context is never trusted from the client.** It is derived from the authenticated identity plus a verified membership.
3. **Default deny.** Missing identity, missing membership, missing permission, or missing tenant context yields no data.
4. **Least privilege everywhere.** Runtime database roles, service identities, IPC channels, and LiveKit token scopes are all minimal.
5. **No secrets in code, clients, or commits.** Secrets are injected at runtime through validated environment configuration.
6. **Realtime is a delivery channel, never a source of truth.** Socket.IO delivers only what the database already persisted and authorized.

## 2. Threat model

Threats are identified by asset, threat actor, attack vector, and the control that mitigates it. Severity is a pre-implementation estimate used for prioritization; it is not a verified measurement.

### 2.1 Tenant isolation

**Assets:** all tenant-owned business data (messages, conversations, channels, files, memberships, roles, notifications, meeting data, audit events).

| Threat | Attack vector | Control (per ARCHITECTURE.md §D) |
|---|---|---|
| Cross-tenant read by guessed ID | Direct API call with another tenant's ID | RLS policy `tenant_id = current_setting('app.tenant_id', true)`; missing context returns no rows |
| Cross-tenant write/update/delete | API or worker targeting another tenant's row | RLS `WITH CHECK` on writes; 0 rows affected; composite foreign keys prevent cross-tenant references |
| Tenant context leakage across pooled connections | A session-level tenant variable persisting on a reused connection | Transaction-scoped context only via `set_config('app.tenant_id', …, true)`; no session-level tenant variables and no global mutable tenant state; the tenant context is established by an explicit transaction helper (`PrismaService.transactionWithTenant`) inside each Prisma interactive transaction, so it never persists beyond that transaction |
| Bypassing RLS with a privileged role | Application accidentally running under the migration/owner role | Three separated roles; migration role never used at request time; runtime role has no `BYPASSRLS` and is not a superuser; this is a release-blocking defect |
| Worker job acting on a revoked membership | Queued job executing after the user was removed | Worker re-establishes tenant context and re-checks membership and authorization at execution time |
| Socket.IO subscription traversal into another tenant's rooms | Malformed or guessed room names | Rooms named `t:{tenantId}:...`; tenant resolved from the authenticated socket session, never from client input; join authorized before subscription |
| Cursor/pagination manipulation to enumerate another tenant's messages | Modified `since` cursor or pagination parameters | Server-side authorization per conversation; results scoped by verified membership, not by client-supplied values |

**Implemented tenant-context mechanism (M2).** The current implementation does **not** use a Prisma extension that wraps every operation. Instead, tenant context is established explicitly, per transaction, through a helper on the centralized `PrismaService`: `transactionWithTenant(tenantId, fn)`. The helper opens a Prisma interactive transaction, runs `set_config('app.tenant_id', <uuid>, true)` (the trailing `true` makes the setting transaction-scoped, equivalent to `SET LOCAL`), and then runs the caller's workload against that transaction. Because the setting is transaction-scoped, it is discarded when the transaction ends and cannot leak across transactions or reused pooled connections. There is intentionally **no global mutable tenant variable**, and the tenant id is a required argument validated as a UUID before it is applied. Callers must pass a tenant id derived from authenticated context (future auth middleware); the helper never reads a tenant id from an untrusted request body.

**Database roles (M2).** Three application database roles are separated by purpose:

| Role | Purpose | Privileges | Used at request time? |
|---|---|---|---|
| **Administrator** (container `POSTGRES_USER`, e.g. `postgres`) | First-time initialization only (runs `init.sh`) | Superuser | **No** — never used by the application or migrations |
| **Schema-migration-owner** (`motionexai_migrator`) | Owns the schema and tables; runs Prisma migrations | Non-superuser, `CREATEDB` (for `migrate dev` shadow DB), owns schema/tables | **No** — migration-time only, never for request queries |
| **Runtime-application** (`motionexai_app`) | All request-time database access | Non-superuser, no `BYPASSRLS`, does **not** own tenant tables; minimal `SELECT/INSERT/UPDATE/DELETE` granted by the migration | **Yes** — the only role the API connects with |

**Connection separation (M2, Prisma 6.x).** The runtime and migration connections are wired as two distinct Prisma datasource URLs in `apps/api/prisma/schema.prisma`: `url = env("DATABASE_URL")` for the Prisma Client runtime (connects as `motionexai_app`) and `directUrl = env("DATABASE_MIGRATION_URL")` for Prisma CLI migration commands (`migrate deploy` / `migrate dev` / `db push`, connect as `motionexai_migrator`). `directUrl` is a Prisma 6.x datasource field (removed in Prisma 7). The runtime `PrismaService` is **never** initialized with migration credentials, and migration credentials are **never** exposed through the application `ConfigService`, which reads `DATABASE_URL` only.

**Schema ownership on fresh init (M2).** On first-time initialization of a new `pg_data` volume, `infra/docker/postgres/init.sh` runs `ALTER SCHEMA public OWNER TO "motionexai_migrator"` as the PostgreSQL initialization administrator, so the migration-owner owns the schema and every table/index/constraint the migration creates. The runtime role keeps schema `USAGE` only and never gains ownership. This step is part of the **fresh-volume** path only: the M2 isolation verification was run against an **existing, manually-provisioned** local database whose schema ownership was established out-of-band, and `init.sh` is designed to run once on first initialization and does **not** rerun against existing volumes. The fresh-volume path is specified and statically validated but **not executed** in the authoring environment (Docker unavailable); the developer must verify it on a fresh volume.

The **Keycloak database role** (`keycloak_app`) is **separate and unrelated** to the application's three roles above. It is a non-superuser role created by `init.sh` for the Keycloak identity provider's own database (`keycloak`), which is a distinct database from the application database (`motionexai`). Keycloak connects as `keycloak_app`; the application never uses this role, and the application's tenant-isolation roles never touch the Keycloak database.

**Security limitation (M2).** The runtime database role (`motionexai_app`) **can** set the custom PostgreSQL GUC `app.tenant_id` (via `set_config`), because that is exactly how the tenant context is applied. Consequently, Row Level Security is a strong backstop against **accidental** missing tenant filters and **application-level** mistakes — a query that forgets to establish tenant context, or that applies the wrong context, sees no rows (fail-closed). However, RLS does **not** independently protect against **arbitrary SQL execution under the runtime role**: a caller who can run raw SQL as `motionexai_app` could set `app.tenant_id` to any tenant id it can name and thereby read that tenant's rows. RLS is therefore not a substitute for correct, server-side authorization. The tenant context **must** be derived server-side from the authenticated identity and a verified **active** membership, and **client-supplied tenant IDs must never be trusted**. This is why M3 (authentication + the tenant guard that resolves and validates membership) is a required prerequisite before any tenant-scoped endpoint is exposed.

**Verification:** the cross-tenant authorization test matrix in ARCHITECTURE.md §D.10, run against real PostgreSQL with the runtime role. The **database isolation portion** (eight RLS cases: cross-tenant read/update/delete rejected, missing-context fail-closed, no context leak between transactions, runtime role cannot bypass RLS) is **Passed verification** (M2) on **PostgreSQL 16** (owner-local) and **PostgreSQL 17** (LMArena authoring environment). The remaining AT-01 portions (Socket.IO room scoping, worker re-check) are **Not yet executed**.

### 2.2 Authentication

**Assets:** user credentials, OIDC tokens, sessions, MFA state.

| Threat | Attack vector | Control |
|---|---|---|
| Credential compromise | Phishing, guessing, credential stuffing | Keycloak-managed OIDC, password policy, MFA (TOTP, passkeys); rate limiting at the identity provider |
| Token theft and reuse | Stolen access/refresh token | Short-lived access tokens; refresh token rotation with reuse detection; token validation on every request |
| PKCE bypass | Authorization code interception without PKCE | Authorization code flow with PKCE required for web and desktop |
| Session fixation | Reusing a session identifier across authentication | New session/device record created at login; tokens bound to the authenticated subject |
| Account takeover via email | Compromised mailbox | Email verification; password reset with Keycloak-controlled flow and audit |
| MFA bypass | Replay of a captured MFA challenge | Challenge-response with single-use challenges; no MFA code accepted outside the Keycloak flow |

**Verification:** identity, session and tenant-guard tests (AT-02 portion). **Status: Authentication/session/membership-gate portion Passed verification (M3, 28 tests, PostgreSQL 17); MFA, refresh-token rotation and the full AT-02 flow Not yet executed.**

**M3 implementation notes (authentication).** The API validates OIDC access tokens against Keycloak's JWKS (`KeycloakTokenValidator` via `jose`), enforcing signature, issuer and audience. It then issues its **own** short-lived HS256 session token (`SessionService`) bound to a server-side `sessions` record, so session lifetime and **revocation are authoritative in the application database and take effect immediately**, independent of Keycloak token expiry (ADR-004). The tenant context is established only after a **verified active membership** (`TenantGuard` + `MembershipService`), never from a request body; a missing/invalid/revoked session yields 401, and a valid session with no active membership yields 403 (fail-closed). The session secret (`AUTH_SESSION_SECRET`) is the API's own signing secret — never a database credential, never exposed to clients, validated at startup (min length 16).

### 2.3 Authorization

**Assets:** permissions, roles, organization resources.

| Threat | Attack vector | Control |
|---|---|---|
| Privilege escalation | Injecting a higher role or permission claim | Permissions resolved from the application database (tenant-scoped roles), never from client-supplied claims; role changes take effect immediately |
| Broken access control on a route | Calling an admin or protected endpoint directly | Server-side authorization on every route; UI route protection is UX-only, never a security control |
| Stale authorization after a revocation | Token still valid after role/membership change | Authorization reads from the application database on every request, independent of token expiry |
| Policy bypass for conditional access | Accessing from a disallowed IP or unmanaged device | `PolicyModule` evaluates IP/device policies for protected actions; revocation is authoritative in the database |
| Information disclosure in errors | Error messages revealing existence of another tenant's resources | Generic deny responses; no existence leakage in errors |

**Verification:** RBAC and policy tests (AT-02, AT-03, AT-05). **Status: Not yet executed.**

### 2.4 WebSockets (Socket.IO)

**Assets:** realtime delivery, presence state, subscription set.

| Threat | Attack vector | Control |
|---|---|---|
| Unauthenticated connection | Socket.IO connection without a valid session | Authentication validated at handshake; no anonymous sockets |
| Unauthorized subscription | Subscribing to another tenant's or another user's rooms | Subscription set derived server-side from verified membership; authorization re-checked on every join |
| Cross-tenant room name injection | Crafted room name containing another tenant's ID | Room names constructed server-side only; client-supplied room values are never used to build room names |
| Replay or injection of realtime events | Forged event payloads claiming to be new messages | Realtime is delivery-only; the database is the source of truth; clients deduplicate by message ID and sequence |
| Stale subscription after revocation | Socket still subscribed after session revoked | Revocation publishes a tenant-scoped event that forces disconnect and clears subscriptions before any re-subscription |
| Redis adapter cross-instance leakage | Fan-out routing to an instance that allows cross-tenant access | Redis adapter keys on the full tenant-scoped room name; every instance enforces the same handshake authorization |

**Verification:** socket authorization and revocation tests (AT-01, AT-03). **Status: Not yet executed.**

### 2.5 LiveKit tokens and media

**Assets:** LiveKit API keys, room tokens, meeting media, meeting membership.

| Threat | Attack vector | Control |
|---|---|---|
| LiveKit secret exposure to clients | Secrets bundled in web/desktop code | API keys and secrets stay on the server; clients receive only short-lived, scoped room tokens (ADR-006) |
| Token forgery or over-scoping | Client minting its own room token, or a token granting more than the holder's permissions | Tokens minted server-side per request; token scope matches verified membership and permissions (e.g. no recording capability unless granted) |
| Unauthorized room join | Joining a meeting without membership | `MeetingModule` verifies tenant membership, meeting membership, and conditional access before issuing a token |
| Token replay after expiry | Reusing an expired room token | Short-lived tokens; refresh requires re-authorization |
| Meeting chat bypassing tenancy | Sending meeting messages outside the tenant model | Meeting chat reuses the existing conversation and message system; it inherits tenant scoping, RBAC, sequence, idempotency and audit |
| Screen sharing abuse | Screen-share requesting arbitrary sources | Electron screen-share IPC restricted to a fixed allow-list of source types; no arbitrary path or executable arguments |

**Verification:** meeting and call tests (AT-07). **Status: Not yet executed.**

### 2.6 Electron IPC and desktop

**Assets:** local file system access, native notifications, deep-link handling, shell access.

| Threat | Attack vector | Control |
|---|---|---|
| Remote code execution via renderer | Malicious or compromised web content reaching Node APIs | `nodeIntegration: false`, context isolation on, no insecure `remote` module |
| Arbitrary IPC invocation | Renderer sending an unsupported IPC message | Only allow-listed IPC channels exist; no dynamic channel registration from the renderer |
| Deep-link command injection | Malicious `motionexai://` link triggering unintended actions | Deep links parsed strictly against a fixed, validated scheme; no untrusted input passed to shell or file APIs |
| Shell/openExternal abuse | Opening attacker-controlled external URLs | `shell.openExternal` restricted to validated, allow-listed targets |
| Insecure credential/session storage | Tokens written to an insecure local store | Secure Electron settings; tokens stored in the OS-secured store; no secrets in plaintext local files |
| File publication without scanning | A malicious binary shipped or uploaded | Malware scan (ClamAV) before any file is published; rejected files are never published |

**Verification:** desktop security tests as part of AT-03 and AT-09. **Status: Not yet executed.**

### 2.7 File uploads

**Assets:** uploaded files, object storage, download URLs.

| Threat | Attack vector | Control |
|---|---|---|
| Malicious file upload | Uploading a file containing malware | ClamAV scan in quarantine; file stays in `scanning` until clean; rejected files are never published |
| Path traversal in storage | Crafted filename escaping the intended storage area | Server-generated object keys; user filenames never used directly as storage paths |
| Public or over-permissive bucket | Direct access to objects bypassing authorization | No public buckets; short-lived signed URLs only; separate quarantine and published areas |
| Unauthorized download | Downloading another tenant's file by guessed URL | Signed URLs are scoped and short-lived; download authorization re-checked; cross-tenant access denied by tenant scoping |
| Oversized or malicious content | DoS via huge uploads or malformed content | Upload size limits and content validation; signed upload URLs limited to the expected object |
| Metadata and content leakage | Serving file content or metadata to unauthorized users | Access re-authorized before serving; content types and ranges validated |

**Verification:** file tests (AT-09). **Status: Not yet executed.**

### 2.8 Secrets and configuration

**Assets:** database credentials, Keycloak client secrets, LiveKit API keys, Redis/MinIO/SMTP credentials, VAPID keys, signing certificates.

| Threat | Attack vector | Control |
|---|---|---|
| Secrets committed to the repository | Accidental or intentional inclusion in source | No `.env` credentials committed; secrets supplied via environment variables at runtime; secret scanning in CI |
| Weak or missing secret validation | Application starting with missing or malformed secrets and failing later | Startup environment validation (`packages/config`) fails fast on missing or invalid required secrets |
| Secret leakage through logs or errors | Secrets appearing in logs, error messages or client responses | Secrets are never logged, never returned in responses, and never embedded in client bundles |
| Secret exposure to clients | LiveKit keys, DB credentials, or signing keys reaching web/desktop | Server-only secrets; clients receive only scoped, short-lived tokens |
| Compromised secret with no rotation path | No way to rotate a leaked secret | Rotation procedures defined per secret type at deployment; rotation is an owner-approved operational step |

**Verification:** secret-handling review and configuration tests in CI (M1). **Status: Not yet executed.**

## 3. Control summary

| Area | Primary controls | Verifying tests | Status |
|---|---|---|---|
| Tenant isolation | RLS, composite FKs, transaction-scoped context, role separation, socket room scoping | AT-01 | Database RLS isolation (roles, policy, transaction-scoped context, 8 tests) **Passed verification** (M2); socket room scoping Not yet executed |
| Authentication | OIDC + PKCE, token validation, session records, MFA | AT-02 | OIDC token validation (JWKS), session issuance/revocation, membership-based tenant guard **Passed verification** (M3, 28 tests, PostgreSQL 17); MFA and full AT-02 Not yet executed |
| Authorization | Database-resolved permissions, server-side guards, PolicyModule | AT-02, AT-03, AT-05 | Not yet executed |
| WebSockets | Handshake authentication, server-side subscription scope, revocation | AT-01, AT-03 | Not yet executed |
| LiveKit tokens | Server-minted short-lived scoped tokens, membership-gated join | AT-07 | Not yet executed |
| Electron IPC | Context isolation, allow-listed channels, validated deep links, secure storage | AT-03, AT-09 | Not yet executed |
| File uploads | Quarantine + ClamAV, signed URLs, no public buckets | AT-09 | Not yet executed |
| Secrets | Environment-only injection, startup validation, no client exposure | CI review (M1) | Not yet executed |

## 4. Documented vs. verified

The distinction between these states is deliberate and is tracked consistently across the project:

- **Documented** means the control is specified in architecture and security documents and is planned for implementation in a named milestone.
- **Verified** means the control has been implemented and its tests have been executed and passed, recorded in `docs/TEST_REPORT.md`.

No control, test, or acceptance test is marked as passed until it has been executed. The **database tenant-isolation control (M2)** — the three separated roles, `ENABLE`+`FORCE ROW LEVEL SECURITY`, the tenant-isolation policy, and transaction-scoped `set_config('app.tenant_id', …, true)` context — is **verified** (8 PostgreSQL-backed RLS tests passed). The **authentication control (M3)** — OIDC token validation against Keycloak JWKS, API-issued session tokens with authoritative revocation, and the membership-based tenant guard — is **verified** (28 M3 tests passed on PostgreSQL 17). All other controls and the remaining product acceptance test portions remain **Not yet executed**.

## 5. Open security items requiring owner decision

| Item | Why it matters |
|---|---|
| Hosting region and data residency | Determines which tenant data may be stored where |
| Data retention periods and legal hold | Governs how long tenant and audit data is kept |
| Code-signing certificates and release distribution | Required for trusted Electron distribution |
| Web Push VAPID key ownership and management | Required for push notification security |
| Production email provider (replacing Mailpit) | Transactional email in production |
| LiveKit deployment and TURN configuration | Media reachability in restricted networks |
| Recording and transcription scope and consent | Additional privacy and compliance obligations |
