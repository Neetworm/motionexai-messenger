# MotionexAI Messenger — Requirements Traceability

- **Version:** 1.1
- **Date:** 2026-12-05
- **Status:** Generated — mapping complete. M2 (database) and M3 (authentication) implementation coverage is **Passed verification**; remaining milestones are **Not yet executed**.
- **Source of requirements:** Enterprise Communication & Collaboration SaaS — Master Development Scope v1.0 (4 December 2026)
- **Related:** `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`

This matrix maps every requirement from the master scope to the architecture that satisfies it, the milestone that implements it, and the acceptance test that verifies it. No requirement has been dropped. P0/P1/P2 are release ordering only; all requirements remain in scope.

## Legend

| Column | Meaning |
|---|---|
| Requirement | Requirement ID and function from the master scope |
| Priority | Release sequence from the master scope (P0/P1/P2) |
| Architecture coverage | Where the requirement is satisfied (ARCHITECTURE.md reference) |
| Modules | Backend modules responsible for implementation |
| Milestone | Implementation milestone (see ARCHITECTURE.md / DECISIONS.md sequence) |
| Acceptance test | Verifying test |
| Implementation status | Current implementation status |

## Requirement map

| Requirement | Priority | Architecture coverage | Modules | Milestone | Acceptance test | Status |
|---|---|---|---|---|---|---|
| **TEN-01** — Workspace registration, idempotent provisioning, workspace switching | P0 | A.2, B (TenantModule), C.2, D.2 | TenantModule, AuthModule, MembershipModule | M4 | AT-02 | Database tenancy foundation (M2: tenant table + RLS isolation) **Passed verification**; membership-based tenant gate (M3) **Passed verification**; registration/provisioning + switcher Not yet executed |
| **IAM-01** — Global identity and authentication | P0 | A.6, B (AuthModule), C.1, D.1 | AuthModule, MembershipModule, UserModule | M3 | AT-02 | Global identity table (M2) + **Keycloak/OIDC authentication, session issuance, membership-based tenant guard (M3) — Passed verification** (28 tests, PostgreSQL 17). Workspace switcher + RBAC Not yet executed |
| **RBAC-01** — Tenant-scoped roles and permissions | P0 | A.2, B (RBACModule), C.3, D.3 | RBACModule, MembershipModule | M5 | AT-02, AT-05 | Tenant-scoped role column on membership (M2) in place; RBAC enforcement Not yet executed |
| **SEC-01** — Conditional access and policy enforcement | P0 | A.2, B (PolicyModule), C.3, C.12, D | PolicyModule, AuthModule, MembershipModule | M15 (hooks designed from M3) | AT-03 | RLS tenant-isolation control (M2) **Passed verification**; conditional access Not yet executed |
| **MSG-01** — Direct and conversation messaging | P0 | A.2, B (ConversationModule, MessageModule), C.4, D | ConversationModule, MessageModule | M7 | AT-04 | Not yet executed |
| **MSG-02** — Durable, ordered messaging with realtime delivery and offline sync | P0 | A.2, A.7, B (MessageModule, RealtimeModule), C.5, C.6, C.7 | MessageModule, RealtimeModule, worker | M7 | AT-04 | Not yet executed |
| **ORG-01** — Organization structure: teams and channels | P0 | B (TeamModule, ChannelModule), C.5 | TeamModule, ChannelModule, DepartmentModule | M10 (channels), M6 (teams) | AT-06 | Not yet executed |
| **DIR-01** — Organization directory | P0 | B (UserModule, DepartmentModule), D.1 | UserModule, DepartmentModule, MembershipModule | M10 | AT-06 | Not yet executed |
| **GST-01** — Guest access | P1 | A.2, B (MembershipModule), D.2 | MembershipModule, RBACModule | After M6 (P1 scope) | AT-06 | Not yet executed |
| **NTF-01** — In-app, Socket.IO and push notifications | P0 | A.2, A.7, B (NotificationModule), C.11 | NotificationModule, RealtimeModule, worker | M11 | AT-08 | Not yet executed |
| **NTF-02** — Notification preferences and delivery control | P1 | B (NotificationModule), C.11 | NotificationModule | M11 | AT-08 | Not yet executed |
| **INT-01** — External integrations (WhatsApp and similar) | P2 | E.3 (WhatsApp adapter), B (MessageModule read port) | MessageModule, worker, integration adapter | P2 (adapter, after M7) | AT-09 | Not yet executed |
| **AUT-01** — Audit logging and compliance records | P0 | B (AuditModule), C.3, C.12, D | AuditModule, all emitting modules | M5 (with RBAC), extended per feature | AT-05 | Not yet executed |
| **SRCH-01** — Search over messages and content | P0 | B (SearchModule), E (search port), D | SearchModule, read ports of Conversation/Message | M14 | AT-04 | Not yet executed |
| **FILE-01** — Secure file upload, scanning and download | P1 | A.2, B (AttachmentModule), E.1 (StorageProvider) | AttachmentModule, worker, ClamAV, MinIO | M13 | AT-09 | Not yet executed |
| **CALL-01** — Audio/video calls, meetings, meeting chat, screen sharing | **Pilot (moved from P1, ADR-006)** | A.2, A.8, B (MeetingModule), C.8, C.9, C.10, E.1 (MediaProvider) | MeetingModule, ConversationModule, MessageModule, PolicyModule | **M9** | AT-07 | Not yet executed |
| **ANN-01** — Announcements | P1 | B (ConversationModule, ChannelModule), A.2 | ChannelModule, ConversationModule | M10 | AT-06 | Not yet executed |
| **TASK-01** — Workflow automation / tasks | P2 | E.3 (workflow), B (worker) | worker, tenant-scoped business data | P2 | AT-09 | Not yet executed |
| **AI-01** — AI-assisted features | P2 | E.3 (AI), B (worker, read ports) | worker, AI provider interface, read ports | P2 | AT-09 | Not yet executed |
| **RPT-01** — Reporting and analytics | P1 | B (worker), A.2 | worker, tenant-scoped aggregation | P1 | AT-10 | Not yet executed |
| **BILL-01** — Billing and plans | P2 | A.2, B (TenantModule) | TenantModule, billing provider | P2 | AT-10 | Not yet executed |
| **PLAT-01** — Platform administration | P0 | A.2, B (RBACModule, AuditModule), E | RBACModule, AuditModule, platform console routes | M5, M8 (console) | AT-02, AT-05 | Not yet executed |
| **COMP-01** — Compliance (retention, data handling, controls) | P1 | A.2, B (AuditModule, PolicyModule), D | AuditModule, PolicyModule, worker (retention) | M5, M13, M15 | AT-03, AT-05, AT-10 | RLS isolation control (M2) **Passed verification**; retention/handling Not yet executed |

## Acceptance test coverage

| Test | Verifies | Requirements covered | Status |
|---|---|---|---|
| **AT-01** | Tenant isolation: cross-tenant read/write/delete, missing context, socket rooms, worker re-check | SEC-01, TEN-01, MSG-02, COMP-01 | Database isolation (cross-tenant read/write/delete, missing context) **Passed verification** (M2, 8 RLS tests, PostgreSQL 16 owner-local + PostgreSQL 17 LMArena); socket rooms + worker re-check Not yet executed |
| **AT-02** | Identity, login, workspace switch, role assignment and permission enforcement | IAM-01, TEN-01, RBAC-01, PLAT-01 | Identity/authentication + membership-gate portion **Passed verification** (M3, 28 tests, PostgreSQL 17); workspace switch + RBAC enforcement Not yet executed |
| **AT-03** | Conditional access, session and socket revocation | SEC-01, COMP-01 | Not yet executed |
| **AT-04** | Messaging: send, ordering, idempotency, delivery, sync, search | MSG-01, MSG-02, SRCH-01 | Not yet executed |
| **AT-05** | RBAC enforcement and audit records for sensitive actions | RBAC-01, AUT-01, PLAT-01, COMP-01 | Not yet executed |
| **AT-06** | Organization structure, directory, teams, channels, announcements, guests | ORG-01, DIR-01, ANN-01, GST-01 | Not yet executed |
| **AT-07** | Meetings: creation, join, audio/video, meeting chat, screen sharing | CALL-01 | Not yet executed |
| **AT-08** | Notification delivery across channels and preferences | NTF-01, NTF-02 | Not yet executed |
| **AT-09** | Files, integrations, automation, AI output | FILE-01, INT-01, TASK-01, AI-01 | Not yet executed |
| **AT-10** | Reporting, billing and compliance retention | RPT-01, BILL-01, COMP-01 | Not yet executed |

## Coverage notes

- **All requirements are mapped.** No requirement is unassigned, and no module is introduced that is not tied to a requirement.
- **P0/P1/P2 are ordering, not scope.** Every requirement remains in scope. The only scope decision made is ADR-006: meetings and calls moved from P1 into the pilot at M9.
- **Milestone order follows ADR-006.** Meetings (CALL-01) are implemented at M9, immediately after the core messaging foundation (M7) and the web messaging client (M8).
- **M2 database foundation and M3 authentication foundation are implemented and verified.** M2 maps to: **schema** (`apps/api/prisma/schema.prisma`: `Organization`/`User`/`Membership`), **migration** (`init_tenant_foundation/migration.sql`: DDL + grants + RLS), **database roles** (`motionexai_migrator` schema-migration-owner + `motionexai_app` runtime, non-superuser/no BYPASSRLS/no table ownership, plus separate `keycloak_app`), **RLS policies** (`ENABLE`+`FORCE` on `memberships`, `memberships_tenant_isolation` policy, fail-closed), **transaction-scoped tenant context** (`PrismaService.transactionWithTenant` via tagged `$queryRaw` `set_config('app.tenant_id', …, true)`), and **tests/verification evidence** (8 PostgreSQL-backed RLS isolation tests, `prisma migrate deploy`, recorded in `docs/TEST_REPORT.md`). The owner-local **PostgreSQL 16** migration and RLS run is **Passed verification** (30 tests); the LMArena **PostgreSQL 17** run is also **Passed verification** (34 tests at M2; 64 tests at M3).
- **M3 authentication foundation (implemented and verified on PostgreSQL 17).** Maps to: **`AuthModule`** (`apps/api/src/auth/`: `KeycloakTokenValidator` JWKS validation via `jose`, `IdentityService` global-identity resolution, `SessionService` HS256 session tokens + `sessions` table + authoritative revocation, `MembershipService` active-membership verification under RLS, `TenantGuard` membership-based tenant context), **migration** (`add_auth_sessions/migration.sql`: global `sessions` table, runtime-role grants, no RLS), **contracts** (`packages/contracts/src/auth.ts`: session/tenant-switch DTOs), **config** (`packages/config`: `KeycloakConfig` + `SessionConfig`), and **endpoints** (`GET /v1/auth/session`, `POST /v1/auth/logout`, `POST /v1/tenants/switch`, `GET /v1/me`). **Verification evidence:** 28 M3 authentication/tenant-guard tests (real JWKS server + real PostgreSQL RLS), recorded in `docs/TEST_REPORT.md`. This advances IAM-01 (authentication + membership gate) and the TEN-01/SEC-01 membership-gate portion. The full AT-02 acceptance test remains distinct — workspace switcher UI, RBAC enforcement and later product behavior are not complete merely because the M3 tests pass.
- **Requirement text** is summarized from the master scope's requirement ID list and the product definition in the engineering instructions. If a requirement's exact wording in the source document differs from this summary, the source document governs; the ID, module and milestone mapping remain valid.

## Reverse traceability (module → requirements)

| Module | Requirements |
|---|---|
| AuthModule | IAM-01, SEC-01, PLAT-01 |
| TenantModule | TEN-01, BILL-01, PLAT-01 |
| MembershipModule | TEN-01, IAM-01, GST-01, RBAC-01, SEC-01 |
| UserModule | IAM-01, DIR-01, NTF-01 |
| RBACModule | RBAC-01, SEC-01, PLAT-01, COMP-01 |
| DepartmentModule | ORG-01, DIR-01 |
| TeamModule | ORG-01 |
| ConversationModule | MSG-01, ORG-01, ANN-01, CALL-01, INT-01 |
| ChannelModule | ORG-01, ANN-01 |
| MessageModule | MSG-01, MSG-02, SRCH-01, INT-01, CALL-01 |
| RealtimeModule | MSG-02, NTF-01, SEC-01 |
| MeetingModule | CALL-01, SEC-01 |
| NotificationModule | NTF-01, NTF-02 |
| PolicyModule | SEC-01, COMP-01, CALL-01, AI-01 |
| AttachmentModule | FILE-01, COMP-01 |
| SearchModule | SRCH-01 |
| AuditModule | AUT-01, COMP-01, PLAT-01 |
| worker (apps/worker) | MSG-02, NTF-01, FILE-01, TASK-01, AI-01, RPT-01, COMP-01 |
