# MotionexAI Messenger — Revised MVP Roadmap (Scope Reduction)

- **Version:** 1.1
- **Date:** 2026-12-05
- **Status:** **APPROVED by the product owner** (final scope lock + authorisation to begin M3). M0–M3 complete; M4 is the next milestone.
- **Related:** `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/PROJECT_STATE.md`

This document records the **MVP scope reduction** approved by the owner as a direction, and the resulting revised MVP roadmap. The **original Master Scope is preserved**: no requirement is deleted. Requirements that are not part of the MVP are **moved into the Post-MVP backlog** and remain in scope for later delivery, tracked in `docs/REQUIREMENTS_TRACEABILITY.md`.

## 1. Scope reduction principle

The MVP is reduced to the **internal pilot** defined by ADR-006: the core messaging foundation (tenancy, identity, RBAC, conversations, durable messaging with realtime delivery, and the web messaging client) plus the meetings/calls pilot. Everything beyond that — notifications, files, search, conditional access, the full organization/directory/channel surface, Electron desktop, integrations, tasks, AI, reporting, billing, and compliance retention — moves to the **Post-MVP backlog**.

The reduction is a **re-phasing**, not a cancellation. The Master Scope and its requirement IDs (TEN-01 … COMP-01) remain the source of truth; this roadmap reassigns delivery timing.

## 2. Revised MVP scope (M0–M9)

| Milestone | Work | Requirements | Status |
|---|---|---|---|
| M0 | Architecture blueprint, documentation baseline, traceability, threat model | All (foundation) | **Complete** |
| M1 | Monorepo, tooling, environment validation, Docker Compose infra, CI skeleton | §13 | **Complete** |
| M2 | Database foundation: schema, roles, RLS, tenant context, isolation tests | §14, AT-01 (database portion) | **Complete — approved and closed** |
| M3 | Keycloak/OIDC authentication + membership-based tenant guard | IAM-01 | **Complete — implemented and verified (PostgreSQL 17, 28 tests)** |
| M4 | Workspace registration, idempotent provisioning, workspace switcher | TEN-01 | Planned |
| M5 | RBAC engine, guards, permission matrix, append-only audit | RBAC-01, AUT-01, PLAT-01 (core) | Planned |
| M6 | Members, invitations, departments, teams; **explicit design of safe cross-tenant job discovery and outbox processing under RLS** | IAM-01, ORG-01 (teams) | Planned |
| M7 | Conversations + durable messaging: sequence, idempotency, outbox, worker, Socket.IO, sync | MSG-01, MSG-02 | Planned |
| M8 | Web messaging client: three-panel UI with full state coverage | §16, PLAT-01 (console) | Planned |
| M9 | Meetings and calls (pilot): LiveKit lifecycle, room tokens, audio/video, screen sharing, meeting chat | CALL-01 | Planned |

**MVP requirements (in scope):** TEN-01, IAM-01, RBAC-01, AUT-01, MSG-01, MSG-02, ORG-01 (teams only), PLAT-01 (core console), CALL-01 (pilot). Plus the M2 database foundation (already complete) and the M6 outbox/job-discovery design.

## 3. Post-MVP backlog (deferred, preserved)

These requirements are **deferred** from the MVP and moved to the backlog. They remain in scope per the Master Scope and are tracked in `docs/REQUIREMENTS_TRACEABILITY.md`; they are **not** cancelled.

| Milestone (deferred) | Work | Requirements | Notes |
|---|---|---|---|
| M10 | Channels, directory, presence, announcements | ORG-01 (channels), DIR-01, ANN-01 | ORG-01/DIR-01 are P0 but deferred past the MVP pilot core |
| M11 | Notifications: in-app, Socket.IO, Web Push, preferences | NTF-01, NTF-02 | NTF-01 is P0 but deferred from MVP |
| M12 | Electron desktop: security baseline, tray, notifications, deep links, screen-share picker | §16, NTF-01 | |
| M13 | Secure files: quarantine, ClamAV, signed URLs | FILE-01, COMP-01 (retention) | |
| M14 | Search on PostgreSQL full-text | SRCH-01 | SRCH-01 is P0 but deferred from MVP |
| M15 | Conditional access: IP/device policies, sessions, revoking live sockets | SEC-01, COMP-01 | SEC-01 is P0 but deferred from MVP; hook points designed from M3 |
| — | Guest access | GST-01 | P1, after M6 |
| — | Reporting and analytics | RPT-01 | P1 |
| — | External integrations (WhatsApp and similar) | INT-01 | P2 |
| — | Workflow automation / tasks | TASK-01 | P2 |
| — | AI-assisted features | AI-01 | P2 |
| — | Billing and plans | BILL-01 | P2 |

**P0 requirements deferred to Post-MVP as part of this reduction:** NTF-01 (notifications), SRCH-01 (search), SEC-01 (conditional access), and the channel/directory portions of ORG-01/DIR-01. These are preserved in the Master Scope and the backlog; they are not dropped.

## 4. Worker database-role decision (approved for MVP)

Approved by the owner (Option A): the worker **reuses the runtime `motionexai_app` database role**. No separate `motionexai_worker` PostgreSQL role is created at MVP.

Conditions (binding):
- No migration credentials in the worker.
- No superuser or `BYPASSRLS` privileges.
- Tenant-specific jobs use **transaction-scoped** tenant context.
- Tenant context comes from **trusted, validated job metadata**.
- No cross-tenant RLS bypass.
- Worker operations preserve tenant isolation.

A separate worker role may be reconsidered later if compliance, auditing, or operational requirements justify it. The worker/system identity is an **application-level identity**, not a separate PostgreSQL role (see `docs/ARCHITECTURE.md` §A.5 and ADR-005).

## 5. M6 design obligation (recorded)

M6 must explicitly design **safe cross-tenant job discovery and outbox processing under Row Level Security**. This must be solved through correct, RLS-scoped queries and validated job metadata — **not** through unrestricted database privileges or a role that bypasses RLS. Recorded in `docs/ARCHITECTURE.md` §A.4.

## 6. M2 closure

M2 — Database Foundation is **approved as complete**. The two verification environments are recorded separately (never merged):

- **Owner-local PostgreSQL 16:** 30 tests passed, including 8 RLS tests.
- **LMArena PostgreSQL 17:** 34 tests passed, including 8 RLS tests.

The fresh-volume `init.sh` execution remains a **follow-up infrastructure verification item**; it does **not** block M2 closure or M3.

## 7. Next step

The revised MVP roadmap is **approved** by the product owner (final scope lock, with the binding clarifications recorded in the owner decision). **M3 — Keycloak/OIDC authentication + membership-based tenant guard — is implemented and verified.** The next milestone is **M4 — workspace registration, provisioning and workspace switcher**. Each milestone stops for owner verification before the next begins.
