# O-04 Implementation Report

## Progress

- O-03 checkpoint retained at `e3a5bda`; O-04 changes remain uncommitted.
- Corrected cardinality: channel conversations are optional one-to-one; receipts are conversation/member sequence cursors, not message relations.
- Added additive migration `20261208010000_add_durable_messaging` for conversations, messages, receipts, and outbox. Canonical direct pairs use lexically ordered Membership IDs plus a tenant/pair unique constraint. All tenant references use composite FKs; messages have tenant/sender/client-ID idempotency and unique conversation sequence constraints. New tables enable and force RLS and grant runtime CRUD under tenant policies.
- Isolated database `motionexai_o04a_1796552107527` created only after verifying `current_database=motionexai`, `current_user=motionexai_migrator`, and `rolcreatedb=true`. All six migrations, including O-04, applied successfully there. Active DB was not migrated.
- O-04B now exposes tenant-guarded direct/channel conversation resolution, authorized conversation listing/get, send, before-sequence history, and after-sequence synchronization. Sends lock conversation sequence, recheck idempotency after lock, persist message and outbox atomically, and reject conflicting retries.
- Exact commands/results: `pnpm.cmd --filter @motionexai/api exec prisma validate --schema prisma/schema.prisma` PASS; `pnpm.cmd --filter @motionexai/api prisma:generate` PASS; `pnpm.cmd --filter @motionexai/contracts build` PASS; `pnpm.cmd --filter @motionexai/api typecheck` PASS; `pnpm.cmd --filter @motionexai/api build` PASS. `prisma migrate deploy --schema prisma/schema.prisma` against isolated DB PASS (6/6 migrations). Vitest against isolated DB: `o02.integration.test.ts`, `o03.integration.test.ts`, `o03.rbac.policy.test.ts`: 3 files, 40 tests passed.
- Added Socket.IO server bound to the Nest HTTP server. Handshake validates application session and active membership; subscribe/send/sync operations revalidate session workspace and membership and use the shared messaging service. A tenant-context polling loop dispatches durable outbox messages to currently authorized sockets; offline clients recover via sync. Realtime client now exposes typed subscribe/send/sync and event listeners.
- Socket.IO transport integration: `pnpm.cmd exec vitest run apps/api/src/messaging/__tests__/realtime.gateway.test.ts` PASS (1 real client/server test: rejects invalid session, accepts valid session, authorizes subscription, acknowledges shared-service send). `pnpm.cmd --filter @motionexai/realtime-client typecheck` PASS. API typecheck/build PASS.
- Isolated catalog inspection confirmed conversations, messages, message_receipts, message_outbox all have `relrowsecurity=true`, `relforcerowsecurity=true`, and runtime `motionexai_app` SELECT grant.
- No O-04-specific PostgreSQL acceptance suite has yet been authored/run. O-04A/B remain incomplete against the requested test matrix. Schema/migration catalog RLS/grants introspection has not yet been recorded.

## Current files

Modified: `apps/api/prisma/schema.prisma`, `apps/api/src/auth/auth.module.ts`, `packages/contracts/src/index.ts`.
Created: `apps/api/prisma/migrations/20261208010000_add_durable_messaging/migration.sql`, `apps/api/src/messaging/messaging.controller.ts`, `apps/api/src/messaging/messaging.service.ts`, `apps/api/src/messaging/realtime.gateway.ts`, `apps/api/src/messaging/__tests__/realtime.gateway.test.ts`, `packages/contracts/src/messaging.ts`. Dependency additions: API `socket.io` runtime and `socket.io-client` dev dependency (with lockfile change).

## Frontend integration contracts

REST (Bearer application session; tenant comes from the session):
- `GET /v1/messaging/conversations` and `GET /v1/messaging/conversations/:id`
- `POST /v1/messaging/direct` body `{ membershipId }`; `POST /v1/messaging/channels/:channelId/conversation`
- `POST /v1/messaging/conversations/:id/messages` body `{ clientMessageId, content }`
- `GET /v1/messaging/conversations/:id/messages?before=<sequence>&limit=50`
- `GET /v1/messaging/conversations/:id/sync?after=<sequence>&limit=100`
- `POST /v1/messaging/conversations/:id/receipts` body `{ state: "delivered"|"read", sequence }`
- `GET /v1/messaging/unread-counts`

Socket.IO `/socket.io` handshake auth `{ token: <application session> }`:
- `conversation:subscribe` `{ conversationId }` ack `{ ok }`; `conversation:unsubscribe` `{ conversationId }`
- `message:send` `{ conversationId, clientMessageId, content }` ack `{ ok, message }`; server event `message:created` `{ eventId, tenantId, conversationId, message }`
- `message:sync` `{ conversationId, after? }` ack `{ ok, items, highWaterSequence }`
- `receipt:update` `{ conversationId, state: "delivered"|"read", sequence }` ack `{ ok, receipt }`; broadcast `receipt:updated` includes receipt cursors, `membershipId`, `state`
- `unread:get` `{}` ack `{ ok, counts: [{ conversationId, count }] }`
- `presence:changed` `{ tenantId, membershipId, state: "online"|"offline" }` emitted on first connection/last disconnect for a membership; duplicate concurrent connections do not cause false offline transitions.

## R-024 targeted corrections

- Session validation compares signed JWT `tid` with the authoritative mutable session tenant, rejecting stale workspace-bound tokens while preserving null-tenant initial sessions and switch-issued matching tokens.
- Receipt and presence broadcasts revalidate each socket's session and active membership; receipt recipients also reauthorize conversation access. Outbox dispatch uses a single-flight poll guard and processes/marks rows in the same tenant transaction, leaving pending rows available after rollback.
- Message events now include `type: "message.created"`; realtime client unwraps receipt acknowledgments, times out all ack calls after 5 seconds, and supports acknowledged conversation unsubscribe.
- Checks: contracts, API-client, and realtime-client builds passed; API typecheck and build passed. Focused `session.service.test.ts`, `auth.service.test.ts`, and `realtime.gateway.test.ts`: 3 files, 21 tests passed. These cover issuance/binding/workspace switching and transport auth; silent-renewal browser behavior was not directly exercised in this batch.

## Critical verification follow-up

- Executed pnpm.cmd exec vitest run apps/api/src/messaging/__tests__/realtime.gateway.test.ts: PASS, 1 real Socket.IO client/server test. It verifies invalid session rejection, valid session connection, authorized subscribe ack, and shared-service send ack; messaging service/database are mocked in this test.
- This run did not verify two-client persisted delivery, PostgreSQL-backed concurrent sends/idempotency/rollback, cross-tenant/private rejection, revoked membership/workspace switching, receipts/unread, or presence. These remain unverified and are not claimed as passing.
- Existing isolated database motionexai_o04a_1796552107527 remains the target; no active database migration was run in this follow-up.
