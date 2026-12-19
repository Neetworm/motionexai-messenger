# M26 Runtime Stability Investigation

Date: 2026-12-18
Branch/checkpoint: `feature/m26-collaborative-spreadsheets` / `fc7c1708f00559c80e174601559f60c708a691dd`

## Spreadsheet access-loss root cause

The protected spreadsheet grant was not being revoked. The existing authentication provider silently renews a workspace session by issuing a replacement application session and then revoking the prior session. Every five seconds, the realtime gateway revalidates connected sockets. When it found the old socket session revoked, it cleared the spreadsheet room and emitted `spreadsheet:access_revoked`. The browser treated that event as permanent document revocation and cleared the editor. This matches the observed periodic `/me`, session and tenant calls and successful spreadsheet snapshot requests in the API logs.

Three client/server behaviors made recovery worse: the gateway returned `not_found` for every subscription exception, the client treated HTTP 401 as a document permission denial, and Socket.IO does not automatically reconnect after a server-initiated disconnect. A transient/authentication failure could therefore close the editor permanently or leave it offline until refresh.

## Corrections

- Replaced/expired application sessions and conditional-access failures now leave spreadsheet rooms and disconnect the stale socket without emitting a document-revoked event. The client reconnects with the current AuthProvider session, reauthorizes the room, and resynchronizes the snapshot.
- The gateway emits permanent membership-loss notices only after a separate active-membership check confirms the membership is no longer active. Spreadsheet grant revocations continue to use the committed permission outbox event and existing authorization lock.
- Subscription acknowledgements now distinguish confirmed `not_found`, `unauthorized`, and recoverable `unavailable` failures. The client treats only confirmed 403/404 resource denials as permanent access loss; 401 and transient errors retain a recoverable sync state.
- Automatic bounded-backoff reconnect handles server disconnects and exhausted Socket.IO retries. It obtains its next handshake token from the existing workspace-bound session request runner.

Tenant scope, server-side active-membership checks, spreadsheet grants, forced RLS, and confirmed access-revocation behavior remain enforced.

## File download investigation

This is independent of the spreadsheet/session defect. PostgreSQL has nine ready file records in the protected workspace. A read-only check against the configured private bucket successfully opened the bucket; two objects were present and matched recorded size and SHA-256, while seven returned S3 `NoSuchKey`/404. There were no integrity mismatches. The MinIO service was healthy, the protected runtime still selected its existing private bucket, and the configured application credentials could read existing objects. The API intentionally maps storage GET failures to HTTP 503, so these seven metadata rows explain repeated 503 responses when those missing objects are requested. No objects, metadata, bucket policies, or credentials were changed. Recovering the seven missing contents requires locating an authorized source copy; this change does not fabricate or replace them.

The existing file integration suite is guarded to require its dedicated test bucket and was skipped by that safety gate. File validation, upload concurrency, and the read-only object checks ran; no file upload or storage mutation was performed.

## Verification

- Web spreadsheet/session, auth/workspace, messaging realtime, and file API tests: **48 passed across 5 files**.
- API spreadsheet PostgreSQL/Socket.IO, auth/session, tenant guard, messaging PostgreSQL, realtime gateway, file validation, and upload-concurrency tests: **55 passed, 1 environment-gated skip across 7 files**. The new owner/editor integration test rotates both application sessions three times, verifies no false revocation, reconnects both sockets, and confirms cell events continue. Existing cross-tenant, suspended-member, and actual grant-revocation cases passed.
- API and web TypeScript checks passed. API production compile and web production build passed. The web build emitted the existing non-fatal `react-hooks` ESLint plugin conflict.
- O-15 CoreOnly startup passed. Runtime checks: API health 200, protected API 401 without a session, web 200, Keycloak OIDC discovery 200. Current listeners: API PID 23100, web PID 16088; web build ID `rE7iwb3DHHqjUlRBvtUUN`.
- Protected demo remains at migration 15/15 with RLS on all spreadsheet tables. Existing organization/user/membership/channel/conversation counts remain 5/2/9/12/13. Message count was 27 at final inspection (26 at the previous M26P handover); this investigation wrote no demo rows. Two spreadsheet documents and one collaborator grant are present.
- Integration tests ran only on a uniquely named restored M15 test database, which was dropped after the tests. The pre-fix application build was preserved outside the checkout with a checksum manifest. The protected demo, storage, credentials, and runtime target were not modified.

## Remaining manual acceptance

The signed-in Brave window could not be driven because the local Computer Use policy denied access to that app. The fix was reproduced with active owner/editor application sessions in the isolated Socket.IO/PostgreSQL integration tests. The project owner should still verify in the browser that:

1. Owner and collaborator sessions stay in the editor across at least three natural silent-renewal intervals and one network reconnect, with cells persisting and live updates continuing.
2. Owner revocation and member suspension still close the collaborator's access promptly.
3. A known-present file downloads successfully. Seven existing ready file records currently point to missing objects and will continue returning 503 until their original contents are recovered from an authorized source.
