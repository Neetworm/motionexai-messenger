# MotionexAI Messenger — F-01 frontend integration

**Baseline:** accepted local Git checkpoint `e3a5bda` (`e3a5bda45cc51de14cf87c7c376b41607b5b04d1` in archive comment).
**Disposition:** implementation candidate, ready for Technical Lead source review and local verification; not accepted or deployed by this author.

## Scope and implementation

All eleven requested F-01 workflows have source-level integration with accepted O-01–O-03 routes and response contracts. The existing Arctic Blue shell (blue/indigo brand, white cards, responsive sidebar, workspace picker, profile and sign-out) is retained visually; mock-backed shell logic is replaced with actual server reads and writes. Existing shared UI primitives are reused. The previous mock conversation and ancillary component files are not changed. The authenticated shell no longer imports or displays the local conversation demo. Messages, meetings, notifications and desktop surfaces are explicitly marked deferred, not represented as working features. Settings displays the verified profile/workspace only.

| Feature | Implementation |
|---|---|
| Dashboard | Selected workspace identity, active membership/department/team counts, authorized visible and joined channels, actual directory counts. No sample presence, messages or notifications. |
| Directory | Member records and statuses, name/email/role search, status filter; owner/admin role assignment, suspend and reactivate controls using shared RBAC functions. Existing owners and admin privilege boundaries respected. |
| Invitations | Create with allowed role, list and revoke pending invitations, display/copy one-time token only on authorized creation, manual private sharing. Acceptance from the signed-in workspace chooser, including users with no workspace. Uses current OIDC access proof and application bearer session. On success refreshes available workspaces and enters the accepted workspace. |
| Departments | List, search, create, update and archive; actual assignment list, add/remove ordinary members, appoint/remove manager-role memberships. |
| Teams | Same operations with active parent department and exact team-scoped manager checks. |
| Channels | Authorized active discovery, joined sidebar, public/private and organization/department/team creation, detail reads, rename/description, archive, join/leave, participant list and add/remove. General is implicit/protected. No private self-join or privileged visibility bypass. |
| Audit | Owner/admin-only event list, limit 25/50/100/200, filter by action/actor/target, timestamps and server-returned safe metadata. |
| States | Loading, empty, retry, success, failure, confirmations for destructive changes and disabled mutation forms while in flight. Snapshot refreshed after successful mutation; denial invalidates stale data. |

## Frontend security and session boundary

- Every organization-specific API call uses the frontend-local `WorkspaceApi` adapter and existing `ApiClient` (`cache: no-store`). It sends the session bearer token, not a trusted client actor/role/tenant header. Assignment payloads use `MemberProfile.membershipId`, never global `userId`.
- The UI derives current permissions from the active caller membership returned by the directory and from server-authorized assignment lists. It is not an authorization boundary; the server decides every operation. Managers need actual scope, current role and (for managing channels) participating creator status. Public team scope never falls back to department membership. Owner/admin never get a private-channel listing or participant controls for an undisclosed channel.
- Shell is keyed by user, tenant and role; data, selection, invitation tokens and audit results are in component memory only. Unmount cancels queued reads and discards late results; every scoped request verifies the expected current UI and stored tenant context. Responses that contain a mismatching tenant ID are rejected. Global invitation acceptance checks the returned user/status before entering the new tenant.
- A small integration addition to `AuthProvider` is necessary because the accepted API rebinds an existing session record when switching workspace. The new `runSessionRequest` executes F-01 requests inside the **existing** provider serial queue used by switch/renew/logout. It reads the current token at execution time and holds the queue until an already-dispatched request settles. It does not change PKCE, token exchange, renewal scheduling, bootstrap or logout. A transport timeout does not establish whether the server stopped handling a request: the provider refuses to rebind the same uncertain token until a fresh session is established or the user signs out/in. No automatic mutation retries are performed.
- The provider change mitigates same-app races; it is **not** a substitute for backend session binding checks. In the attached accepted `SessionService.validate`, the signed tenant claim is not compared with the current session record's tenant. A copied bearer or another independent client could still reuse a stale token after rebind; Codex/Technical Lead should review the server-side behavior separately (e.g. immutable tenant-bound sessions or a validated stale-token rejection strategy compatible with tenant switching). No backend changes are made here.
- Role-based menus are not granted from browser-local demo state. Ordinary members can read department/team metadata, but assignment lists remain administrator/scoped-manager-only per the accepted controllers. General cannot be renamed, archived or manually removed. Unauthorized detail reads invalidate the current snapshot instead of showing stale details. External changes are reflected on refresh/re-entry or server denial, not pushed live in F-01.
- No invitation token is put in URLs, persistent browser storage or logs. Tokens are held only in the creating view until dismissed/navigated away; acceptance uses a masked field. Clipboard copying is explicit. No automated emails are claimed.

## Exact changed-file inventory

### Modified existing files (4)

- `apps/web/app/page.tsx` — authenticated user/tenant/role keyed shell; actual workspace view instead of preview banner; keyed onboarding.
- `apps/web/components/onboarding/onboarding-screen.tsx` — invitation acceptance, refresh workspace list, sign out / use correct account, coordinated busy state.
- `apps/web/components/shell/app-shell.tsx` — replace mock-backed state with server-backed organization navigation and views, preserve visual language; deferred collaboration routes are honest placeholders.
- `apps/web/lib/auth-provider.tsx` — minimal serialized F-01 request boundary and protection against rebinding uncertain sessions; existing auth lifecycle preserved.

### New source and test files (10)

- `apps/web/components/organization/accept-invitation.tsx` — signed-in global acceptance form.
- `apps/web/components/organization/channels.tsx` — scoped channel and participation management.
- `apps/web/components/organization/common.tsx` — shared form, assignments, states, and UI building blocks.
- `apps/web/components/organization/dashboard.tsx` — live-source organization dashboard and audit interface.
- `apps/web/components/organization/people.tsx` — directory, member administration and invitations.
- `apps/web/components/organization/structure.tsx` — department and team management.
- `apps/web/lib/workspace-api.ts` — typed local adapter for accepted endpoints.
- `apps/web/lib/workspace-data.ts` — tenant snapshot loader and presentation-level scope helpers.
- `apps/web/lib/workspace-session.ts` — pre-dispatch session/scope checks and uncertain-transport tracking.
- `apps/web/lib/__tests__/f01.test.ts` — API mapping, session and permission/snapshot unit tests.

### New handover file (1)

- `apps/web/F01_IMPLEMENTATION_REPORT.md` — this report.

The ZIP contains 15 files (4 modified + 11 new including report). No deleted files. Comparison with the uploaded checkpoint verified that all non-web files are byte-identical. No changes to backend, worker, shared packages, dependencies, lockfile, environment files, migrations or database. No Git commit, push or deployment performed.

## Actual verification

Environment available: Node.js 22.16.0 and global TypeScript 5.8.3 (not the repository's Windows Node 20.20.2 / TS 5.6.3 runtime). The archive contains only selected source/package files, not a complete checkout (including missing root `tsconfig.base.json`, several workspace packages, backend main/CORS config and infrastructure). No installed pnpm, React, Next.js or Vitest toolchain was available. An actual npm registry probe failed with `EAI_AGAIN`, so installing missing dependencies was not possible.

| Executed check | Actual result |
|---|---|
| Compare source against uploaded checkpoint | PASS: 14 changed TS/TSX files, all under `apps/web`; 4 modified and 10 new. No deleted or out-of-scope files. |
| TypeScript `transpileModule` on all changed TS/TSX files | PASS: 14/14, 0 syntax/transpilation diagnostics. |
| Isolated strict `tsc --noEmit` | PASS: actual shared contracts/API/auth-client, existing API/token storage, and new workspace adapter/data/session modules. Temporary config resolves package imports to attached source. |
| Supplemental React component/prop structural check | PASS using temporary approximate external-library declarations (React/UI/Lucide/Vitest). This is **not** a real React/Next.js typecheck. No temporary declarations are included in ZIP. |
| F-01 test bodies executed via Node test runner | PASS: 13/13, 0 failed, 0 skipped. The test file uses Vitest's `it` and Node assertions; a temporary harness transpiled actual TS, resolved actual contract/API-client source, and mapped the `it` import to `node:test`. No actual Vitest run. |
| API route mapping test | PASS: 36 scoped operations plus invitation acceptance (37 total) checked via mocked fetch, including POST/DELETE assignment bodies, proof header, no-cache and no client-supplied tenant headers. Extra denial cases exercised. |
| Full pnpm/Next.js build, real web workspace typecheck/lint | NOT EXECUTED — dependencies and full checkout unavailable. |
| Browser runtime, Keycloak login/refresh and live backend E2E | NOT EXECUTED — no live local stack in this environment. |
| Database / migrations | NOT APPLICABLE — no database modifications; no DB tests executed for F-01. |

The 13 tests cover: exact endpoint methods/paths/bodies and auth, stale tenant/identity, stored tenant mismatch, changed scope and cancellation, OIDC acceptance proof, expired session and sign-out, uncertain transport, membership-vs-user IDs and exact team scope, private visibility and General/inactive-scope controls, demoted manager, authorized assignment loads, mismatched tenant/revoked membership, and ordinary employee assignment-read suppression.

No local runtime or backend security acceptance is claimed. The real React typecheck and browser smoke test are mandatory before Technical Lead acceptance.

## Remaining limitations and backend follow-ups

No additional endpoints are necessary to implement the eleven specified F-01 workflows. The following limitations are deliberately not addressed with speculative APIs:

- O-04 message contracts are pending; no send/read/sync/socket or presence feature has been implemented by F-01. Existing demo messaging is disconnected from authenticated channels.
- Channel listing returns authorized **active** channels only; no archived-channel discovery/restore endpoint is in the accepted contract. Archive is functional; restoring/browsing archive history is not offered.
- General membership is implicit. Department/team assignment listing is limited to authorized administrators/scoped managers; no separate ordinary employee assignment-details endpoint is assumed.
- Invitation delivery is manual token sharing; no accepted email sending/resending endpoint. Browser acceptance requires Keycloak verified email and the `x-oidc-access-token` header. The attached archive omits current API bootstrap/CORS config, so browser preflight for that header must be verified locally (if it fails, Codex should inspect the accepted CORS config).
- Organization settings mutations, notifications, search across messages, file sharing, meetings and desktop distribution are deferred. Dashboard counts only returned records, not global hidden private-channel totals.
- Pilot-scale assignment preloading makes one authorized GET per department/team for owner/admin or manager (expected manager 403/404 is handled without exposing unauthorized rows). For large tenants a future batch scope-summary contract may improve latency; no new API was invented for this task.
- Same-browser queue protection does not solve independent-client stale bearer replay; see server session binding follow-up above. No auth behavior beyond the documented request boundary/uncertain-token handling was deliberately changed.
- No visual browser review was possible. Existing style primitives and responsive breakpoints are used; local browser verification is required. State is refreshed after mutation/denial and by explicit refresh or workspace re-entry; it is not realtime. Reload/refresh remounts forms, clearing unsaved edits.

## Local integration — PowerShell (from repository root)

Review ZIP before applying. This overlay only changes the listed web files and checks whether any of them have changed since checkpoint. It does not check out older backend code or touch Codex's work.

```powershell
Set-Location 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$repo = (Get-Location).Path
$zip = Join-Path $HOME 'Downloads\MotionexAI_F01_frontend_integration.zip'
$stage = Join-Path $env:TEMP ('motionexai-f01-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $stage
$paths = @(Get-ChildItem -LiteralPath $stage -Recurse -File | ForEach-Object {
    $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
})
if ($paths.Count -ne 15 -or @($paths | Where-Object { $_ -notlike 'apps/web/*' }).Count -gt 0) {
    throw 'Unexpected F-01 archive inventory.'
}
$paths | Sort-Object
$tracked = @(git diff --name-only e3a5bda -- apps/web)
if ($LASTEXITCODE -ne 0) { throw 'Could not compare local web files to e3a5bda.' }
$untracked = @(git ls-files --others --exclude-standard -- apps/web)
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect untracked web files.' }
$conflicts = @($paths | Where-Object { $_ -in $tracked -or $_ -in $untracked })
if ($conflicts.Count -gt 0) {
    $conflicts
    throw 'Overlapping local web changes detected. Review and merge those files instead of overwriting them.'
}
# After reviewing source and approving this overlay:
foreach ($path in $paths) {
    $target = Join-Path $repo $path
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
    Copy-Item -LiteralPath (Join-Path $stage $path) -Destination $target -Force
}
git status --short -- apps/web
```

Run checks using your existing installed dependencies and accepted shared packages. Do not copy `.env.example` over actual environment files or run migrations for this frontend task. If Codex is actively changing/building shared packages, coordinate the verification run rather than racing the same build outputs.

```powershell
pnpm -r --filter './packages/*' build
if ($LASTEXITCODE -ne 0) { throw 'Shared package build failed' }
pnpm --filter '@motionexai/web' typecheck
if ($LASTEXITCODE -ne 0) { throw 'Web typecheck failed' }
pnpm exec vitest run apps/web/lib/__tests__/f01.test.ts
if ($LASTEXITCODE -ne 0) { throw 'F-01 tests failed' }
pnpm --filter '@motionexai/web' build
if ($LASTEXITCODE -ne 0) { throw 'Web build failed' }
```

Use the existing local API and Keycloak stack. Start or restart the web application from the root (no backend startup changes):

```powershell
pnpm --filter '@motionexai/web' dev
```

Open `http://localhost:3000`. If the web dev server is already running, restart it after the overlay. Keep the existing API at `http://localhost:3001` and Keycloak at the configured issuer; do not modify any actual credentials.

## Local browser acceptance checklist

Use distinct test accounts and disposable organizations; do not suspend production members. These are **proposed tests, not executed results**.

1. Sign in as owner; verify workspace name/role/dashboard counts and General; create a second workspace; switch repeatedly. Verify no private channel names, directory records, invitation tokens or audit results from the prior workspace. Verify refresh and logout/relogin.
2. Owner creates manager/member invitations; copy the one-time token, sign out, sign in with the intended verified Keycloak email, paste token in the chooser, accept, enter the new workspace. Wrong email and consumed/revoked/expired token rejected by the server; verify correct account works. Confirm browser preflight succeeds for `x-oidc-access-token`.
3. Owner changes member to manager, suspends/reactivates a disposable employee. Test administrator cannot grant admin or owner, manage owner/admin targets or revoke admin invites. Ordinary member sees directory without privileged controls; restricted server routes deny mutations.
4. Create two departments and teams; assign actual employees and appoint managers. Manager can edit/assign ordinary members in explicit scope, not other scopes or manager assignments. Demote manager, refresh and check controls disappear. Archive test department/team; effective team status and channels must reflect inactive parent.
5. Create organization-wide public, scoped public and private channels. For scoped public creation add creator to exact scope first. Employee joins/leaves public channel. Private channel visible only to explicit participants, including denial for a nonparticipant administrator. Add/remove participant and refresh the other account; after removal the private channel is not listed or accessible. Parent department membership alone must not grant team-channel discovery/join.
6. General shows implicit active membership and no leave/edit/archive/remove control. Archive a disposable ordinary channel and verify it disappears from the active list. No mock conversation appears on any real channel.
7. Owner/admin opens audit view; verify actual invitation/role/department/team/channel actions and timestamps. Manager/member cannot see audit or invitation administration. No raw tokens or private conversation details in audit display.
8. Check narrow viewport navigation, empty states, server disconnected/retry states, failed mutation behavior, and session renewal while viewing a workspace. Verify role or tenant switch never reuses prior tenant UI; repeat while reads are pending. Full TypeScript/Next/Vitest evidence and local smoke results should be returned to the Technical Lead.
