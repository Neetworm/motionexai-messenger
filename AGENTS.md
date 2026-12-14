# MotionexAI Messenger Developer Instructions

## Responsibilities and authority

- Garvit is project owner, local supervisor, and final functional tester.
- The Technical Lead is the separate ChatGPT conversation responsible for architecture, orchestration, and implementation acceptance.
- Codex is the primary Senior Software Developer for autonomous implementation, compilation, automated testing, debugging, and source corrections.
- A Senior Developer ChatGPT conversation handles independent frontend tasks and contingency; LMArena is secondary contingency.
- Treat this repository as the authoritative implementation. Documentation can be outdated.

## Product and pilot scope

MotionexAI Messenger is a multi-tenant enterprise communication and collaboration SaaS combining simple messaging, organizational structures, collaboration, and enterprise identity/security. Organizations and their records must remain independently isolated; users may belong to multiple organizations without mixing records.

The immediate objective is a functional internship web pilot, not simultaneous implementation of all 25 envisioned modules. The pilot includes organization creation/settings, authentication and workspace switching, employee administration/invitations, owner/admin/manager/employee permissions, departments/teams/channels (including public/private authorization), persistent real-time messaging and history, synchronization/idempotency, delivery/read receipts and unread counts, basic presence, secure file sharing and malware scanning, permission-aware search, browser notifications, IP restrictions, audit, backup/recovery, and responsive deployment. Demonstration screens are not completed functionality. Preserve the Arctic Blue design language and reuse suitable UI components.

Defer native mobile apps, Windows desktop distribution, advanced meetings, WhatsApp integrations, AI assistants, workflow automation, billing, advanced analytics, and white-label functionality from the narrow web pilot. Windows desktop remains on the broader enterprise P0 roadmap.

## Approved architecture

Maintain the pnpm TypeScript monorepo and modular monolith. Frontend: Next.js, React, TypeScript, Tailwind, shadcn/ui. Backend: NestJS REST and Socket.IO, PostgreSQL 16, Prisma 6.19.3, PostgreSQL RLS. Identity: Keycloak 26, OIDC authorization-code with PKCE, application-issued sessions, application-owned memberships/roles. Supporting infrastructure: Docker Compose, Redis/BullMQ where appropriate, S3-compatible storage, ClamAV, PostgreSQL full-text search initially, and LiveKit for future media.

Applications: `apps/api`, `apps/web`, `apps/desktop`, `apps/worker`. Shared packages: `packages/api-client`, `auth-client`, `config`, `contracts`, `meeting-client`, `realtime-client`, and `ui`. Do not introduce microservices, alternative databases, or unnecessary frameworks.

## Environment

- Repository: `E:\0.Enterprise_Comunication_SaaS\motionexai-messenger`
- Windows/PowerShell; Node.js 20.20.2; pnpm 9.15.4; Prisma 6.19.3.
- Web: `http://localhost:3000`; API: `http://localhost:3001`; Keycloak: `http://127.0.0.1:18080`; issuer: `http://127.0.0.1:18080/realms/master`.
- Use existing environment files without exposing values. Never replace actual environment files with templates.
- API startup must compile TypeScript and then run Node.js to preserve decorator metadata; do not switch API startup to tsx.

## Accepted implementation baseline

- The integrated local web pilot includes authentication and workspace switching, organization administration, departments/teams/channels, durable realtime messaging, files/search, meetings, notifications, conditional access, announcements, tasks, and the approved Option B Arctic Blue frontend. See `README.md` and `docs/` for current scope, operations, verification, and limitations.
- The accepted local database is at migration 14. The 14 migration files are immutable; any future schema change must be additive and separately authorized for its target database.
- The accepted local demonstration was manually confirmed for sign-in and existing workspace/data retention after controlled migration-14 promotion. This does not establish production readiness or resolve R-059.
- R-023 remains resolved: `Channel.isDefault` maps to PostgreSQL `is_default` with `@map("is_default")`; preserve it.

## Mandatory security invariants

- Verify identity and active tenant membership server-side; never trust client-supplied actor, role, or tenant authorization.
- Preserve transaction-scoped `app.tenant_id`, ENABLE and FORCE RLS, and the non-superuser/non-owner/no-BYPASSRLS runtime database role.
- Use tenant-aware foreign keys, explicit tenant predicates, and appropriate uniqueness constraints.
- Never disclose private conversations merely because a user is an owner or admin.
- Recheck authorization for REST, WebSocket connections/rooms, search, files, and background jobs; enforce revoked/suspended membership restrictions.
- Do not log credentials, tokens, or sensitive payloads.
- `User.id` and `Membership.id` differ. Use server-resolved `Membership.id` for organization-specific assignments.
- Preserve `currentActor` authorization and authorization-sensitive transaction locking.

## Invitation and organizational policies

- Generic role endpoints cannot assign owner; protect existing owners. Admins cannot promote members to admin or create/revoke administrator invitations. Audit listing is owner/admin only.
- Invitation tokens are secure, hashed, expiring, single-use; acceptance requires an application session and verified OIDC identity. Do not overwrite existing memberships. Consumption, membership creation, and audit are atomic.
- Managers need current manager role and explicit organizational scope. Only owner/admin appoint/remove department/team managers.
- Private channels require explicit participation; admins cannot self-add without authorization. Department/team-scoped public channels require eligibility. Reuse `channel-access.policy.ts` for messaging authorization.
- Provision `General` transactionally, with implicit membership for active organization members and exactly one default General channel per organization. Preserve historical records while restricting new participation in archived resources.

## O-04 messaging constraints

PostgreSQL is the durable source of truth; Socket.IO is transport. Persist before acknowledging sends. Use client-generated idempotency IDs, deterministic per-conversation sequence, atomic message/outbox writes, reliable delivery and missed-message sync. Authorize every conversation access/subscription and revalidate after membership/workspace changes. Keep delivery and read states distinct. Workers establish authorized tenant context. Preserve these invariants in any future maintenance.

## Development protocol

For authorized assignments, inspect relevant code, implement source/contracts/wiring, add additive migrations, install justified dependencies, build/typecheck/test, debug failures, and use isolated test databases as needed. Remove only test resources created for that verification. Do not ask approval for routine choices covered by the assignment.

Ask approval before fundamental architecture changes, major dependency upgrades, active application database migrations, destructive database operations, unrelated feature changes, commits unless an explicit checkpoint is authorized, or pushes/deployments. Never modify applied migrations, reset the active database, use destructive schema sync, or bypass security controls.

Inspect scripts before running commands. Verify test DB identities without displaying credentials; use unique fixtures and scoped cleanup. Run relevant O-01/O-02/O-03 regressions when modifying shared security/persistence. Report executed, skipped, and failed tests distinctly. Compilation alone does not prove database correctness. Focus on release blockers and meaningful acceptance coverage.

## Communication and deferred work

Perform implementation/debugging yourself where possible; do not make Garvit transfer files or run routine diagnostics. Report functionality, exact changed-file inventory, actual build/test results, migration status, blockers, and decisions needing Technical Lead approval. Use a local handover report where useful. Never claim Technical Lead acceptance without confirmation.

Deferred work includes the existing ESLint plugin conflict, production CORS and identity configuration, production session/token hardening, demo-state removal, backup/monitoring/recovery, and R-059 meeting-media token invalidation. R-086 larger-history unread aggregation remains a measured scalability consideration. Address only when specifically authorized or when a genuine release blocker requires it.
