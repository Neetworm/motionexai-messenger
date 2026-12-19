# M26 Collaborative Spreadsheets API

## Frontend imports

- Shared models and event types: `@motionexai/contracts`
- Workspace-scoped production client and hook: `apps/web/lib/spreadsheets-api.ts` (`@/lib/spreadsheets-api` in the Next.js app)
- Integrated presentation: `apps/web/components/spreadsheets/index.tsx` (`@/components/spreadsheets` exports `SpreadsheetsWorkspace` and `WorkspaceProps`)
- Backend controller and module: `apps/api/src/spreadsheets/spreadsheets.controller.ts` and `apps/api/src/spreadsheets/spreadsheets.module.ts`

Use `useSpreadsheetClient()` inside the existing `AuthProvider`. It returns `SpreadsheetClient | null` while authentication or workspace selection is incomplete. The hook binds the adapter to `identity.userId` and `activeWorkspace.tenantId`, routes REST calls through `runSessionRequest`, and disposes all Socket.IO state when the user or workspace changes. For non-hook integration, `createSpreadsheetClient(config)` accepts `{ userId: string; tenantId: string; runSessionRequest: SessionRequestRunner; baseUrl?: () => string }` and returns the `SpreadsheetClient` contract. `MotionexSpreadsheetClient` is also exported for advanced integration. Call `dispose()` when the workspace view unmounts. The adapter derives REST and socket credentials through the existing `runSessionRequest`; callers must not supply actor, membership, role, or tenant claims.

```ts
const sheets = useSpreadsheetClient();
const list = await sheets?.list();
```

The shared `SpreadsheetClient` methods and return types are:

| Method | Signature | Return |
| --- | --- | --- |
| `list` | `list()` | `Promise<SpreadsheetSummary[]>` (owned and shared documents; inspect `role`) |
| `create` | `create(title: string)` | `Promise<SpreadsheetSummary>` |
| `getSnapshot` | `getSnapshot(spreadsheetId: string)` | `Promise<SpreadsheetSnapshot>` |
| `rename` | `rename(spreadsheetId: string, title: string)` | `Promise<SpreadsheetSummary>` |
| `remove` | `remove(spreadsheetId: string)` | `Promise<void>` |
| `listCollaborators` | `listCollaborators(spreadsheetId: string)` | `Promise<SpreadsheetCollaborator[]>` (owner only) |
| `searchMembers` | `searchMembers(query: string)` | `Promise<SpreadsheetMemberOption[]>` |
| `share` | `share(spreadsheetId: string, membershipIds: string[], role: 'EDITOR' \| 'VIEWER')` | `Promise<SpreadsheetCollaborator[]>` |
| `changeRole` | `changeRole(spreadsheetId: string, membershipId: string, role: 'EDITOR' \| 'VIEWER')` | `Promise<SpreadsheetCollaborator>` |
| `revoke` | `revoke(spreadsheetId: string, membershipId: string)` | `Promise<void>` |
| `editCell` | `editCell(operation: CellEditOperation)` | `Promise<CellEditResult>` |
| `subscribe` | `subscribe(spreadsheetId: string, handler: SpreadsheetEventHandler)` | `Promise<SpreadsheetSubscription>` |
| `dispose` | `dispose()` | `void` |

`SpreadsheetSummary.updatedAt` is an ISO timestamp. Revisions and cell versions are non-negative integers. The grid is zero-based, 200 rows by 26 columns. The snapshot contains only touched cells; clearing a cell persists `input: ''` and increments its version, so a later stale write still conflicts. Untouched cells are version zero.

`SpreadsheetCellConflictError` is exported by `@/lib/spreadsheets-api`. It extends `ApiClientError` and exposes the authorized current `cell`, including a versioned clear, for conflict UI. The adapter retrieves that cell from an authorized snapshot after the server rejects a stale write; snapshot authorization failures are propagated to the caller. Exact operation retries return the persisted result. Inputs are limited to 10,000 characters per cell; one atomic share request accepts up to 100 existing membership IDs. Member search requires 2 to 80 characters.

## REST routes

All routes are under `/v1` and require the existing application session and active-workspace `TenantGuard`.

| Route | Operation |
| --- | --- |
| `GET /spreadsheets` | List owned and shared documents |
| `POST /spreadsheets` | Create `{ title }` |
| `GET /spreadsheets/:id` | Read snapshot |
| `PATCH /spreadsheets/:id` | Rename `{ title }` |
| `DELETE /spreadsheets/:id` | Delete; responds `204` |
| `GET /spreadsheets/:id/collaborators` | List owner plus grants (owner only) |
| `GET /spreadsheets/members?q=...` | Search active workspace members |
| `POST /spreadsheets/:id/collaborators` | Atomically grant `{ membershipIds, role }` |
| `PATCH /spreadsheets/:id/collaborators/:membershipId` | Change `{ role }` |
| `DELETE /spreadsheets/:id/collaborators/:membershipId` | Revoke; responds `204` |
| `POST /spreadsheets/:id/cells` | Persist one `CellEditOperation`; its body `spreadsheetId` must match `:id` |

Owner-only routes return `403 FORBIDDEN` to editors/viewers. A document the caller cannot read returns `404 NOT_FOUND` to avoid disclosing its existence. Input validation errors return `400 VALIDATION_ERROR`. A stale cell write returns `409 CELL_VERSION_CONFLICT` with `expectedCellVersion`, `currentCellVersion`, and document `revision` in the standard `details` array. A reused operation ID with a different payload returns `409 OPERATION_ID_REUSED`. Exact retries return the originally committed `CellEditResult`. Infrastructure failures use the standard `500 INTERNAL_ERROR` response.

REST failures reject with `ApiClientError` from `@motionexai/contracts`, carrying `code: ErrorCodeValue`, `status`, `requestId`, `message`, and optional `details`. Stale writes are exposed by the adapter as `SpreadsheetCellConflictError` (`code: CELL_VERSION_CONFLICT`, status `409`) with the authoritative current cell. Realtime subscription denial rejects with `ApiClientError` (`NOT_FOUND`/404 for an unavailable document or `FORBIDDEN`/403 for another rejection); a missing socket acknowledgement rejects with `ApiClientError` (`INTERNAL_ERROR`, status `0`). The client clears subscription state after authorization denial and surfaces access revocation to subscribers.

## Realtime events

The existing authenticated Socket.IO connection accepts `spreadsheet:subscribe` with `{ spreadsheetId }` and acknowledges `{ ok: true, revision, role }`; failure responds `{ ok: false, error: 'not_found' }`. `spreadsheet:unsubscribe` accepts the same payload and acknowledges `{ ok: true }`. The server joins the room only after a successful spreadsheet authorization check, then verifies again to return the current revision. The client performs an authorized snapshot read after the acknowledgement, covering edits in the initialization window.

The adapter consumes `spreadsheet:event` events using the `SpreadsheetRealtimeEvent` union from `@motionexai/contracts`:

- `cell_updated`: `{ type, spreadsheetId, operationId, actorMembershipId, cell, revision }`
- `permission_changed`: `{ type, spreadsheetId, membershipId, role }`; `role` is `EDITOR`, `VIEWER`, or `null` when a collaborator was removed.
- `access_revoked`: `{ type, spreadsheetId }`, sent only to the removed collaborator's active sockets.
- `connection_state`: `{ type, spreadsheetId, connected, reason? }`
- `resynchronization_required`: `{ type, spreadsheetId, reason, expectedRevision, receivedRevision? }`
- `resynchronized`: `{ type, spreadsheetId, snapshot }`

`subscribe(spreadsheetId, handler)` returns `Promise<SpreadsheetSubscription>`. `getState()` returns `{ connected, resynchronizing, revision }`; `reconnect()` requests a socket reconnect when automatic retries have stopped; `unsubscribe()` returns a promise and removes that listener (the server room is left after its final listener unsubscribes). If subscription resolves after its view has unmounted, the view immediately unsubscribes. `SpreadsheetClient.dispose()` clears all subscriptions and disconnects the workspace socket. The web client reconciles through a current authorized REST snapshot on initial subscription, reconnect, and revision gaps; it buffers cell events across reconciliation and ignores duplicates by revision. The durable database/outbox is authoritative. Server processing failures leave events pending for retry, but successful Socket.IO emits are not client-acknowledged and transport delivery remains best-effort. A process interruption after emit but before marking can cause a duplicate; consumers should use `operationId` and `revision`. Reconnection snapshot reconciliation recovers persisted state when event delivery is missed.

Cell events are authorized again immediately before Socket.IO emit while the same tenant lock used by permission changes is held. An emit already queued to Socket.IO before a revoke commits cannot be recalled; it may still arrive in the network after the commit, but it precedes the subsequent `access_revoked` event in that socket's order. No cell event is emitted after the revoke transaction has committed. No spreadsheet presence event is published in this increment.

## Authorization behavior

`OWNER` can read/edit, rename/delete, invite existing active workspace members, change grants, and revoke collaborators. `EDITOR` can read/edit. `VIEWER` can read and receive authorized updates. Workspace administrators do not gain implicit access. Suspended members fail workspace authorization; a suspended collaborator's grant remains stored but is excluded from access and active-member search. Verified member emails are returned only to active workspace members. No ownership transfer route exists, and the owner is not represented as a revocable grant.

The integrated workspace exposes a `Spreadsheets` entry in the existing sidebar and renders the spreadsheet library/editor inside the current shell. The URL contains only the page key and never a spreadsheet ID. Notification navigation opens the requested ID in component state and then performs the normal authorized snapshot read. Workspace identity changes dispose the adapter and clear its subscriptions. Local unsaved changes prompt before shell navigation, browser back, or workspace switching; browser unload uses the standard unsaved-change prompt.
