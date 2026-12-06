# F-02 — Messaging frontend integration candidate

**Status:** Source implementation delivered; local browser and O-04 security/runtime acceptance pending. Not approved for production deployment.

## 1. Basis and boundaries

Reviewed the supplied `motionexai-o04-review(1).zip`: messaging controller/service, realtime gateway, shared contracts, API/realtime client source, Prisma messaging model and O-04 report. Cross-checked the accepted `MotionexAI_Frontend_Baseline.zip` (`e3a5bda`) and delivered F-01 source (`MotionexAI_F01_frontend_integration.zip`), including `app-shell.tsx`, `auth-provider.tsx`, `workspace-api.ts`, `workspace-session.ts`, `workspace-data.ts`, `app/page.tsx`, shared UI and web package manifest.

The archive contains only new files under `apps/web`. No F-01, backend, worker, contract, shared-client, migration, package manifest, lockfile or authentication file is overwritten. No dependency added. No repository write, commit, migration, Keycloak change or deployment performed. Existing O-04 code is still a review candidate.

## 2. Implemented workflows

| Requirement | Implementation |
|---|---|
| Direct employee messaging | Active organization member picker using `Membership.id`, actual canonical direct-conversation resolution and send. Existing conversations use known peers from successful resolution or an actual non-self sender in direct history. Unknown peers use a neutral ID-based label; sending is disabled until a current active peer can be identified. |
| Public/private channel messaging | Authorized channel list and real channel conversation resolution. General/active joined channels allow composer; unjoined authorized public channels are read-only. Private visibility is server-controlled; no owner/admin bypass. Channel membership changes remain in F-01. |
| Conversation navigation | Searchable actual conversation list, unread badges, available channel list, mobile thread/list navigation, optional initial direct/channel target. |
| Composer and persistence | React text rendering (no HTML injection), 1–10,000 trimmed characters, `crypto.randomUUID()`, REST durable send, pending/failed state, explicit same-ID/content retry. |
| History/pagination | Latest 50 server messages, earlier pages by exclusive before sequence, stable merge by server ID and BIGINT sequence. Scroll anchoring for older pages. |
| Realtime and recovery | Socket.IO wrapper with authorized subscriptions, `message:created` as a REST-refresh hint, 120 ms coalescing, 12-second fallback refresh, reconnect/resubscribe, paginated sync until actual high-water (bounded to ten 100-row pages per pass; continue next pass). New conversations not yet subscribed appear at next successful refresh. |
| Delivery/read | Persisted sent status only from REST ACK/history. Delivery acknowledgement after selected history is confirmed; explicit Mark read through the captured confirmed cursor. Uses actual nested socket receipt ACK when subscribed and current-token-connected, REST only when socket request has not been dispatched. Incoming observed recipient cursors are monotonic; own receipts do not count as recipient delivery/read. Channel labels count observed recipients, not all recipients. |
| Unread counts | Actual unread response; refreshed on events, reconnect, interval and read action. Missing or stale counts shown as unavailable, never invented as zero. |
| Presence | Only observed same-tenant `presence:changed` events for active directory members. No initial state guessed; unknown shown until event, observation cleared on disconnect/token change. |
| Loading/errors/empty/disconnect | Initial and history loading, actual empty states, transport status, error/retry controls, stale warning, blocked send when authorization cannot be verified, responsive Arctic Blue layout. |

## 3. Design and integration invariants

- `MessagingWorkspace` consumes the F-01 `useAuth()` and `runSessionRequest` interface. It is keyed by verified user ID, tenant ID, membership ID and auth workspace role. Old stores abort queued requests, disconnect sockets, discard subscriptions and clear memory on unmount. Late completions do not publish. No storage of messages, directory records, unread counts, receipts, pending text or bearer tokens in localStorage/sessionStorage. The token exists only in transient adapter/transport memory.
- REST requests execute within the existing serialized session queue, with user and tenant expectations. The adapter waits for all dispatched snapshot reads before releasing the queue. A dispatched send is not aborted to free the queue. Timeout leaves unknown outcome; a retry uses the same UUID and content. Server-side idempotency remains authoritative. Local pending messages survive conversation navigation while the component remains mounted, but not unmount, reload, logout, role/workspace switch or F-01 snapshot reset. There is no durable offline outbox in F-02. Use the same-workspace hidden-mount option below if preserving pending state across F-01 navigation is desired.
- Conversation and message payloads lack an authoritative tenant field in the shared DTO; the frontend cannot establish their tenant independently. It relies on server verified authorization, F-01 session serialization, known conversation IDs, tenant validation on directory/channel responses and socket generation/tenant filtering. The frontend is not a replacement for the pending session/recipient security corrections.
- The socket is replaced when the application bearer token rotates (F-01 published identity/workspace changes trigger a fresh snapshot; periodic refresh also checks rotation). The existing Socket.IO client package is reused. `conversation:subscribe` and `conversation:unsubscribe` are the actual gateway events; legacy `join/leave` wrapper methods are not used. Subscribe and receipt ACKs use a five-second timeout. Reconnect clears subscription state, restores authorized subscriptions and triggers REST sync. Socket.IO transport can remain disconnected while REST works.
- Incoming message events do not directly advance the confirmed sync cursor. Only contiguous rows from authorized REST history/sync do; a send ACK may be displayed as durably stored but does not advance that cursor. Duplicate message IDs are merged; conflicting identities/sequences are rejected. No numeric conversion of PostgreSQL BIGINT cursors. No auto-mark-read for background or hidden views. Older-history gaps are treated as errors.
- Receipts are cumulative. Delivery is acknowledged after loading selected history; other rooms trigger unread refresh, not delivery assertions for unfetched history. Mark read is explicit. On reconnect observed receipt/presence maps are cleared (no snapshot contract); persisted self cursors are reannounced through an actual delivery ACK after catch-up. REST receipt fallback does not broadcast to peers in the supplied backend, so receipt observations may remain unavailable until another socket acknowledgement.
- Conversation list and channel/directory permission refresh use actual backend data. On denial (401/403/404), clear messaging data and socket; on temporary transport errors retain last verified same-workspace history with stale warning and pause send until refresh. Unlisted channels/conversations are removed; archived/inactive channel history is not exposed here because current channel discovery lacks authorized archived metadata. The server must still authorize every operation.

## 4. Exact REST and realtime mapping

REST via existing `ApiClient` or its typed generic `request`:

- GET `/v1/messaging/conversations`, `/v1/messaging/conversations/:id`
- POST `/v1/messaging/direct` `{membershipId}`
- POST `/v1/messaging/channels/:channelId/conversation`
- GET `/v1/messaging/conversations/:id/messages?limit=50[&before=<sequence>]`
- GET `/v1/messaging/conversations/:id/sync?after=<sequence>&limit=100`
- POST `/v1/messaging/conversations/:id/messages` `{clientMessageId,content}`
- POST `/v1/messaging/conversations/:id/receipts` `{sequence,state}` (when socket receipt not dispatched)
- GET `/v1/messaging/unread-counts`, `/v1/members`, `/v1/channels`

Socket.IO URL: origin of `NEXT_PUBLIC_API_BASE_URL`, default `/socket.io` (the supplied locally hosted API uses this mount). Handshake `{token:<application session>}`; `conversation:subscribe` and `conversation:unsubscribe` payload `{conversationId}`; listen to `message:created`, `receipt:updated`, `presence:changed`; `receipt:update` payload `{conversationId,sequence,state}` and ACK `{ok,receipt}`. The transport does not send messages via websocket because REST provides durable ACK and existing session queue protection. REST sync/unread endpoints are the authoritative catch-up path. No speculative field, endpoint or room name.

## 5. Codex integration (exact F-01 shell connection)

### 5.1 Overlay only new files

Run from the repository root in PowerShell. Change `$zip` if downloaded elsewhere. Review before copying. The script refuses to overwrite a different existing file, protecting concurrent frontend work.

```powershell
Set-Location 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$zip = Join-Path $HOME 'Downloads\MotionexAI_F02_messaging_frontend.zip'
$stage = Join-Path $env:TEMP ('motionexai-f02-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $stage
$files = @(Get-ChildItem -LiteralPath $stage -Recurse -File)
$files | ForEach-Object { $_.FullName.Substring($stage.Length + 1) }
git status --short -- apps/web
foreach ($file in $files) {
  $rel = $file.FullName.Substring($stage.Length + 1)
  if ($rel -notlike 'apps\web\*') { throw "Unexpected path: $rel" }
  $dest = Join-Path $root $rel
  if ((Test-Path -LiteralPath $dest) -and
      ((Get-FileHash -LiteralPath $dest).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash)) {
    throw "Conflicting file; review manually: $rel"
  }
}
foreach ($file in $files) {
  $rel = $file.FullName.Substring($stage.Length + 1)
  $dest = Join-Path $root $rel
  if (-not (Test-Path -LiteralPath $dest)) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $dest
  }
}
```

### 5.2 Edit only Codex's integrated `apps/web/components/shell/app-shell.tsx`

This is a manual wiring instruction, not a delivered modification. The current F-01 `OrgPage` union already includes `'messages'`; no change to `dashboard.tsx` is needed. The current F-01 shell already imports `MessageSquare`.

1. Add import:

```tsx
import { MessagingWorkspace } from '@/components/messaging';
```

2. Move this existing object from `laterNav` into `mainNav` (for example after Home). Do not duplicate it. This removes the `Later` badge:

```tsx
{ id: 'messages', label: 'Messages', icon: MessageSquare },
```

3. In the verified-data branch (`data` is non-null, inside existing `<fieldset disabled={busy}>`), insert this alongside the existing Home/Directory/Channels views:

```tsx
{page === 'messages' && (
  <MessagingWorkspace
    membershipId={data.self.membershipId}
    onManageChannels={() => navigate('channels')}
  />
)}
```

4. Replace the old deferred-feature JSX branch (`['messages', 'meetings', 'notifications', 'desktop']...`) with:

```tsx
{['meetings', 'notifications', 'desktop'].includes(page) && (
  <>
    <PageTitle title={pageName} detail="Not connected in this implementation milestone." />
    <Empty>This feature is deferred. No sample records are presented as actual workspace activity.</Empty>
  </>
)}
```

Keep the existing F-01 Joined channels sidebar behavior (channel administration) and all other navigation unchanged. The new Messages page lists the actual authorized channels and supports opening their conversations directly.

**Optional same-workspace retention:** If Codex wants the messaging store and pending UUIDs to survive navigation away from the Messages page, replace step 3 with a hidden mounted wrapper after the first visit. Add state/hook alongside F-01 shell state declarations (unconditional, not inside JSX):

```tsx
const [messagingVisited, setMessagingVisited] = React.useState(false);
React.useEffect(() => {
  if (page === 'messages') setMessagingVisited(true);
}, [page]);
```

Then render inside the verified-data branch:

```tsx
{(messagingVisited || page === 'messages') && (
  <div hidden={page !== 'messages'}>
    <MessagingWorkspace membershipId={data.self.membershipId}
      onManageChannels={() => navigate('channels')} />
  </div>
)}
```

The hidden store continues receiving and refreshing, but never automatically marks read. It still unmounts if F-01 clears its verified snapshot, if workspace picker opens, on logout, or if the keyed shell changes. No app-shell/auth-provider change is needed beyond the shell wiring. If later adding deep links, `initialChannelId` or `initialMembershipId` can open a server-resolved target on first ready render; pass only one. Repeated same target is deliberately not auto-opened again during the same mounted instance.

### 5.3 Verify locally (after Codex has integrated the actual O-04 accepted contracts)

Do not apply a migration from this ZIP; it contains none. O-04 migration/security/runtime acceptance belongs to the backend workstream. In a coordinated local environment, run commands from repository root with the approved O-04 changes and existing dependencies installed. Stop at any failure.

```powershell
pnpm --filter '@motionexai/contracts' build
if ($LASTEXITCODE -ne 0) { throw 'Contracts build failed' }
pnpm --filter '@motionexai/api-client' build
if ($LASTEXITCODE -ne 0) { throw 'API client build failed' }
pnpm --filter '@motionexai/realtime-client' build
if ($LASTEXITCODE -ne 0) { throw 'Realtime client build failed' }
pnpm --filter '@motionexai/web' typecheck
if ($LASTEXITCODE -ne 0) { throw 'Web typecheck failed' }
pnpm exec vitest run apps/web/lib/messaging/__tests__/f02.test.ts
if ($LASTEXITCODE -ne 0) { throw 'F-02 tests failed' }
pnpm --filter '@motionexai/web' build
if ($LASTEXITCODE -ne 0) { throw 'Web build failed' }
```

Start the approved local API/Keycloak/PostgreSQL environment using existing project procedures. `pnpm --filter '@motionexai/web' dev`, then open `http://localhost:3000`. Do not modify verified PKCE/session renewal. The Socket.IO endpoint is on the API origin (normally `http://localhost:3001`). If Codex changes accepted O-04 response/event shapes, reconcile the local adapter with the final contracts before runtime acceptance.

### 5.4 Local two-user acceptance checklist (not yet executed)

1. Open two independent authenticated browser profiles in the same organization. Use an actual invitation/member if necessary. Verify list + active directory, start canonical direct chat from each side, send text, reload and verify persistence and sequence.
2. Open General from both accounts. Send and verify persisted delivery via realtime; check joined private/public channel participation, read-only public discovery, private denial for nonmembers including administrators.
3. Populate at least 60 messages; verify latest 50 and older pagination. Disconnect one client's network or socket, send multiple messages from other, reconnect and verify catch-up without duplicates or lost sequence. Test >100 missed rows. For unknown send outcome, retry the same UUID/content; verify one row persisted.
4. Check sent/delivered/read labels reflect observed server events only. Click Mark read in recipient view and verify actual unread count decreases; hidden view does not mark read. Check presence transition by connecting/disconnecting another active member; do not expect an initial online list.
5. Switch between two organizations (including overlapping employees), confirm old conversation/peer/history/unread/presence state disappears and socket disconnects. Verify silent session renewal while viewing a thread reconnects without losing durable history. Verify logout cleanup and suspended/removed member/channel access denial.
6. Confirm stale-token/recipient revalidation fixes with Technical Lead backend security tests. Run F-01 regression and two-client persisted O-04 acceptance separately. No production deployment until security acceptance.

## 6. Actual verification performed in authoring environment

- Node.js `22.16.0`, TypeScript `5.8.3` (different from owner-side Node 20 / workspace TS version). No full installed Next.js, React, Vitest or Socket.IO dependency graph in this sandbox.
- **19/19 test bodies passed**, zero failures, using Node's built-in test runner with temporary transpile/module alias harness for `vitest`'s `it`. The actual O-04 shared contracts and API client were used. HTTP used mocked fetch, and Socket.IO used deterministic fake client/socket; no server or PostgreSQL was contacted. This does not constitute a real Vitest run or live messaging integration.
- Cases: BIGINT order/dedup/conflict; contiguous cursor/high-water; UUID and pending reconciliation; direct identity gate; channel membership gate; receipt monotonicity/recipient filtering; exact REST methods, paths, headers and bodies; 5xx recovery/403 denial; wrong-tenant snapshot/unavailable unread counts; history + multi-page catch-up + explicit read; same-ID retry; commit-before-lost-response reconciliation; token renewal/revocation/presence cleanup; missing membership fail-closed; late completion after unmount; tenant/subscription filtering and nested receipt ACK; reconnect/resubscribe; receipt timeout without duplicate REST mutation; channel resolution and durable send.
- **Strict integration-module typecheck passed** against actual shared source and F-01 runner using temporary Socket.IO/Vitest declarations (not delivered, not a substitute for real dependency types). **Component structural check passed** against actual F-01 auth provider and O-04 contracts using approximate external React/UI/Lucide types with `noImplicitAny` disabled for JSX intrinsic event declarations. **7/7 TS/TSX transpilation passed**, zero diagnostics. Full web workspace TypeScript typecheck, lint, Next.js build and browser rendering not executed; no live Keycloak, Socket.IO or database test executed.
- The delivered archive is checked against the baseline and F-01 inventory; only new frontend files, no overlap. ZIP integrity verified after creation. Review report is not a claim of runtime acceptance.

## 7. Backend dependencies and identified defects

| Area | Current source behavior / dependency | F-02 behavior and requested backend action |
|---|---|---|
| Direct conversation participants | `ConversationView` omits both participant IDs; canonical pair stored in DB. | Known peers only from explicit successful resolve or actual non-self sender. Empty/outgoing-only restored direct conversation uses neutral short ID and read-only composer until user selects active employee. Request an authorized direct peer membership ID or participant IDs in the actual accepted contract. Do not treat this proposal as implemented. |
| Receipt ACK mismatch | Gateway `receipt:update` returns `{ok,receipt}`, wrapper `updateReceipt()` types the full envelope as `ReceiptView`. | Local bridge unwraps actual nested envelope, validates conversation and cursor; bounded timeout, never a second mutation after uncertain dispatch. Ask Codex to align shared wrapper with gateway. |
| Initial receipt/presence state | No GET snapshot for recipient receipt cursors and no online membership snapshot. Events only. REST receipt endpoint does not broadcast. | Show stored sent, observed delivered/read, observed online/offline only. Unknown after load/disconnect until real events arrive. Request authorized receipt/presence snapshots and consistent realtime broadcast if required for full UI status restoration. |
| Session and recipient revalidation | Technical Lead identified unresolved session binding and per-recipient revalidation issues. O-04 conversation direct authorization presently verifies actor participation, not necessarily other participant activity. Gateway receipt/presence broadcasts do not revalidate every recipient. | F-01 queue, scope keys, stale event filtering and active-known-peer composer guard are defense in depth only. Do not deploy or mark O-04 accepted until backend revalidates session tenant/token and each recipient/resource permission. The frontend cannot repair confidentiality after a server sends unauthorized metadata. |
| List UUID filter | `MessagingService.list()` filters channel relation `id: { not: '' }` on a UUID field. This may produce a PostgreSQL/Prisma UUID error; not reproduced here. | On 5xx only, use existing `unread-counts` (candidate enumerates all authorized conversation IDs, including zero counts) and verify each by actual GET detail. Visible degraded-mode warning; no fallback for auth denial. Fallback ordering/completeness depends on unread response; if list and unread both fail, no safe recovery. Codex should correct list predicate to actual channel-kind/non-null condition and test real PostgreSQL. |
| Message event discriminator | Contract says `ConversationEvent.type` is `message.created`, gateway emits eventId/tenantId/conversationId/message without `type`. | Listen to actual `message:created` event name and validate scoped IDs; no invented type field. Align gateway and contract. |
| Conversation discovery | No tenant-level new-conversation event or initial conversation summary notification. | Poll authorized list/unread every 12 seconds to discover new direct/channel conversations; subscribed message events trigger immediate coalesced catch-up. |
| Archived channel metadata | O-03 discovery is active-channel only, while O-04 read policy may allow archived history. | Hide conversations lacking currently authorized channel metadata. No archive/history extension proposed for F-02. |
| History shape | `MessagePage` type exists but controller returns ascending `MessageView[]`. | Use actual array, derive exclusive before cursor and has-older from first sequence. This implementation targets the supplied source. |

No new backend endpoint is assumed for core direct/channel sends and history. Participant identifiers, initial status snapshots, and security corrections are genuine remaining contract/backend work. Runtime success is conditional on final O-04 acceptance. No speculative message editing, attachments, groups, notifications or deployment implemented.

## 8. Exact archive manifest (all NEW)

- `apps/web/components/messaging/index.ts` — exported component entry.
- `apps/web/components/messaging/messaging-workspace.tsx` — responsive UI and auth lifecycle boundary.
- `apps/web/lib/messaging/api.ts` — typed queued REST adapter and authorized list recovery.
- `apps/web/lib/messaging/model.ts` — sequence, deduplication, cursor, pending, permission and receipt helpers.
- `apps/web/lib/messaging/realtime.ts` — shared realtime wrapper integration, scoped subscriptions, token replacement, bounded ACKs.
- `apps/web/lib/messaging/store.ts` — workspace-local messaging state, history, synchronization, send/retry, unread and receipts.
- `apps/web/lib/messaging/__tests__/f02.test.ts` — 19 executable unit/integration-with-mocks cases.
- `apps/web/F02_IMPLEMENTATION_REPORT.md` — this handover and acceptance report.

**Disposition:** F-02 candidate source ready for Codex/Technical Lead review and wiring. No F-01 files touched. Live integration and O-04 acceptance remain pending.
